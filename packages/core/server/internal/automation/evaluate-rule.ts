// Whether a rule matches an event, and what its run will do. A rule never gets a value here that its owner may not see.

import type { Address, AggregateDb, ReadDb, Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import {
    eventFields,
    exposedFields,
    type NamedField,
    ownerFieldOf,
} from '@tinycld/core/server/internal/automation/checks'
import {
    type ConditionTime,
    conditionTime,
    RULE_TIME,
} from '@tinycld/core/server/internal/automation/condition-time'
import type { Entry, findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { countEnd } from '@tinycld/core/server/internal/automation/failed-runs'
import { sizeOfRow } from '@tinycld/core/server/internal/automation/memory-cost'
import type { EngineServer, EventChange } from '@tinycld/core/server/internal/automation/on-changes'
import { type Actor, ruleActor } from '@tinycld/core/server/internal/automation/owner'
import type {
    DynamicField,
    FieldsContext,
    Row,
    RunOutcome,
} from '@tinycld/core/server/internal/automation/parts'
import {
    type CutTexts,
    fittedPlan,
    hasTooLargeActions,
    isTooLarge,
    shortSummary,
} from '@tinycld/core/server/internal/automation/run-bounds'
import {
    cutFieldsOf,
    type PlannedField,
    type Rule,
    type Run,
    type RunPlan,
    visibleRecord,
} from '@tinycld/core/server/internal/automation/runs'
import { withoutSecret } from '@tinycld/core/server/internal/automation/stored-secret'
import {
    dateOf,
    evaluateConditions,
    numberOf,
    TooSlowError,
} from '@tinycld/core/shared/internal/lib/automation/evaluate'
import { humanizeFieldKey } from '@tinycld/core/shared/internal/lib/automation/helpers'
import {
    conditionsAstSchema,
    ruleActionsSchema,
} from '@tinycld/core/shared/internal/lib/automation/schemas'
import type { TriggerConfig } from '@tinycld/core/shared/lib/automation/types'

/** What a rule runs for. */
export interface Subject {
    trigger: NonNullable<ReturnType<typeof findTrigger>>
    /** The record, with all its fields: only the functions of the package get it. Null for a run with no record. */
    record: Row | null
    /** One for all the rules of the event, so that their plans share the starts of the long texts. */
    cuts?: CutTexts
    isDeleted: boolean
    /** The fields that an update changed. */
    changed: readonly string[]
    /** The users to whom the event belongs. */
    owners: ReadonlySet<string>
    depth: number
    evenIfOff: boolean
}

export interface Evaluated {
    matched: boolean
    error: string | null
    summary: Record<string, unknown>
    /** Null for a run that ends here. */
    plan: RunPlan | null
    /** The conditions took too long, or the actions are too large. A failure of the rule: `countFailedEvaluation`. */
    isFailure?: true
}

const NO_CONDITIONS = { match: 'all', groups: [] }
const BAD_CONDITIONS = 'The conditions of this rule are not correct.'
const TOO_LONG = 'The conditions of this rule take too long.'
const NO_TIME_LEFT = 'Your other rules used the time for this event.'
const BAD_ACTIONS = 'The actions of this rule are not correct.'
const TOO_LARGE =
    'The values of this record and the actions of this rule are too large together. No action was done.'
export const BAD_VALUES = 'The values of this event are not available.'

/** The row with all its fields, with the access of the package that has the trigger. */
export async function storedRow(
    { parts }: Entry,
    collection: string,
    id: string
): Promise<Row | null> {
    return await parts.server.db.get(collection as Address, id)
}

/**
 * The record with its values at the event, also when another write changed the row since then. Null when they are lost:
 * the event was too large for the job, and the row is gone.
 */
export async function recordAtEvent(
    entry: Entry,
    { id, collection, operation, snapshot }: EventChange
): Promise<Row | null> {
    const stored = operation === 'delete' ? null : await storedRow(entry, collection, id)
    return stored === null && snapshot === null ? null : { ...stored, ...snapshot, id }
}

interface Visible {
    fields: NamedField[]
    /** The `sizeOfRow` of the row that a step of the rule can read. */
    rowSize: number
}

const NOTHING: Visible = { fields: [], rowSize: 0 }

/**
 * The declared fields that the rule may see, or null when it may not see the event. A rule of a person sees what the
 * person sees. A rule of the organization sees each declared field.
 */
async function visibleFields(
    { trigger: { entry, trigger }, record, isDeleted, changed }: Subject,
    isPersonal: boolean,
    actor: Actor
): Promise<Visible | null> {
    if (record === null || 'synthetic' in trigger) return NOTHING
    const { schema, server } = entry.parts
    const declared = exposedFields(schema, trigger)
    // No step can read the row of a deleted record
    if (!isPersonal) return { fields: declared, rowSize: isDeleted ? 0 : sizeOfRow(record) }
    // Nobody can read a deleted record, so nothing can say who may see a field with a read rule
    if (isDeleted) {
        return { fields: declared.filter(({ shape }) => !shape.hasReadRule), rowSize: 0 }
    }
    const seen = await server.db.as(actor).get(trigger.collection as Address, record.id)
    if (seen === null) return null
    // The server leaves out the key of a field that the user may not read
    const isSeen = (key: string) => Object.hasOwn(seen, key)
    // A run would tell the person that a hidden field changed
    const causes = trigger.watch?.length
        ? changed.filter(key => trigger.watch?.includes(key))
        : changed
    if (causes.length > 0 && !causes.some(isSeen)) return null
    // The value is of the event, and the right to read it is of now. A value from before can be one that the person could
    // never read, so a field with a read rule counts only while the value is the one that the person reads now.
    const isOfNow = (key: string) => isSame((seen as Row)[key] ?? null, record[key] ?? null)
    const fields = declared.filter(
        ({ key, shape }) => isSeen(key) && (!shape.hasReadRule || isOfNow(key))
    )
    return { fields, rowSize: sizeOfRow(seen) }
}

/** The value in the form of a record. An answer of a form is a text, also for a number and a date. */
function recordValue({ type, value }: DynamicField) {
    if (value === undefined || value === null || value === '') return null
    if (type === 'number') return numberOf(value)
    if (type === 'date') return typeof value === 'number' ? value : dateOf(value)
    if (type === 'boolean') return value === true || value === 'true'
    return value
}

/** The fields of the record with their values, for the conditions and the placeholders. */
export const plannedFields = (fields: readonly NamedField[], record: Row | null): PlannedField[] =>
    fields.map(({ key, label, shape }) => ({
        key,
        label: label ?? humanizeFieldKey(key),
        type: shape.type,
        value: record?.[key] ?? null,
    }))

/** The values that a person reads in the history. */
export const summaryOf = (fields: readonly PlannedField[]): Record<string, unknown> =>
    Object.fromEntries(fields.map(({ key, value }) => [key, value]))

export async function dynamicFields(
    { entry, trigger }: Subject['trigger'],
    context: FieldsContext
): Promise<PlannedField[]> {
    const found = (await entry.triggerParts.get(trigger.id)?.fields?.(context)) ?? []
    return found.map(field => ({
        key: `fields.${field.key}`,
        label: field.label,
        type: field.type,
        value: recordValue(field),
    }))
}

export const ended = (values: Partial<Evaluated>): Evaluated => ({
    matched: false,
    error: null,
    summary: {},
    plan: null,
    ...values,
})

/**
 * Who runs the rule, and the fields that it may see. Null when the owner of the rule may not hear of the event. Ask it
 * before the functions of the package: also a run with an error tells the owner about the record.
 */
export async function accessOf(
    rule: Pick<Rule, 'scope' | 'owner'>,
    subject: Subject,
    db: AggregateDb
) {
    const isPersonal = rule.scope === 'personal'
    if (subject.record !== null && isPersonal && !subject.owners.has(rule.owner)) return null
    const actor = await ruleActor(db, rule)
    const visible = 'refused' in actor ? NOTHING : await visibleFields(subject, isPersonal, actor)
    return visible && { actor, visible }
}

/**
 * What the rule does with the subject. Null when the rule is not about it: then there is no run. `sharedTime` is the
 * time that the rule has together with others.
 */
export async function evaluate(
    rule: Rule,
    subject: Subject,
    db: AggregateDb,
    { log }: EngineServer,
    sharedTime?: ConditionTime
): Promise<Evaluated | null> {
    const { trigger, record, depth, evenIfOff } = subject
    const access = await accessOf(rule, subject, db)
    if (access === null) return null
    const { actor, visible } = access

    const config = (rule.trigger_config ?? {}) as TriggerConfig
    const wantsRule = trigger.entry.triggerParts.get(trigger.trigger.id)?.wantsRule
    // An error in the code of a package must not take the event from the other rules
    const failed = (error: unknown) => {
        log.error('automation.values', 'the trigger gave no values', {
            ruleId: rule.id,
            trigger: trigger.ref,
            ...kindOfError(error),
        })
        return ended({ error: BAD_VALUES })
    }
    try {
        if (record !== null && wantsRule?.(config, record) === false) return null
    } catch (error) {
        return failed(error)
    }

    if ('refused' in actor) return ended({ error: actor.refused })

    const fields = plannedFields(visible.fields, record)
    // Without the dynamic values: the answers of a form go away with the submission, and a copy would stay
    const summary = shortSummary(summaryOf(fields))
    try {
        if (record !== null) {
            const { db } = trigger.entry.parts.server
            const ownerId = rule.scope === 'personal' ? rule.owner : null
            fields.push(...(await dynamicFields(trigger, { db, ownerId, config, record })))
        }
    } catch (error) {
        return failed(error)
    }

    const conditions = conditionsAstSchema.safeParse(rule.conditions ?? NO_CONDITIONS)
    if (!conditions.success) return ended({ error: BAD_CONDITIONS, summary })
    const values = record && new Map(fields.map(field => [field.key, field]))
    let isStarted = false
    const isMatch = () => {
        isStarted = true
        return conditionTime(RULE_TIME)(isLate =>
            evaluateConditions(conditions.data, values, Date.now(), isLate)
        )
    }
    try {
        if (!(sharedTime ? sharedTime(isMatch) : isMatch())) return ended({ summary })
    } catch (error) {
        if (!(error instanceof TooSlowError)) throw error
        // No failure of this rule: else the slow rules of a person turn off the other ones too
        if (!isStarted) return ended({ error: NO_TIME_LEFT, summary })
        return ended({ error: TOO_LONG, summary, isFailure: true })
    }

    const tooLarge = { matched: true, error: TOO_LARGE, summary }
    // It counts: else a rule that never runs stays on, and tells its owner nothing
    if (hasTooLargeActions(rule)) return ended({ ...tooLarge, isFailure: true })
    const actions = ruleActionsSchema.safeParse(rule.actions)
    if (!actions.success) return ended({ matched: true, error: BAD_ACTIONS, summary })
    const plan: RunPlan = {
        trigger: trigger.ref,
        owner: rule.owner,
        depth,
        evenIfOff,
        actions: actions.data.map(withoutSecret),
        fields: record && fields,
        rowSize: visible.rowSize,
    }
    const fitted = fittedPlan(plan, subject.cuts ?? new Map())
    if (fitted === null) {
        // Another person chooses the size of the values, such as the answers of a form, and must not turn off the rule
        const isOfRule = isTooLarge({ ...plan, fields: null })
        return ended(isOfRule ? { ...tooLarge, isFailure: true } : tooLarge)
    }
    return ended({ matched: true, summary, plan: fitted })
}

/** Whether the record is the event of the trigger at all, for any rule. `db` is what the function of the package gets. */
export async function isEvent(
    { entry, trigger }: Subject['trigger'],
    record: Row,
    db: ReadDb
): Promise<boolean> {
    return (await entry.triggerParts.get(trigger.id)?.accepts?.(record, { db })) ?? true
}

/** The users to whom the event belongs. `db` is what the function of the package gets. */
export async function ownersOf(
    { entry, trigger }: Subject['trigger'],
    record: Row,
    db: ReadDb
): Promise<ReadonlySet<string>> {
    if ('synthetic' in trigger) return new Set()
    const { parts } = entry
    const given = entry.triggerParts.get(trigger.id)
    if (given?.owners !== undefined) {
        // The other fields of the row are of now, and the event is from before
        const values = eventFields(parts.schema, trigger, given).map(key => [
            key,
            record[key] ?? null,
        ])
        const ofEvent = { ...Object.fromEntries(values), id: record.id }
        // An event before a new field of the package can have no value for it, and a filter refuses null
        const people: Iterable<unknown> = await given.owners(ofEvent, { db })
        return new Set([...people].filter(id => typeof id === 'string'))
    }
    const field = ownerFieldOf(parts.schema, trigger)
    const owner = field === undefined ? undefined : record[field]
    return new Set(typeof owner === 'string' ? [owner] : [])
}

/** Counts the failure of a rule that took too long, in the transaction that writes its run. */
export async function countFailedEvaluation(
    tx: Tx,
    ruleId: string,
    { isFailure }: Evaluated,
    server: Pick<EngineServer, 'log' | 'notify'>
): Promise<void> {
    if (!isFailure) return
    // The count of now: one job can have many events of the rule
    const rule = await tx.get('core/rules', ruleId)
    if (rule !== null) await countEnd(tx, rule, true, server)
}

/** What the row of a run has from its evaluation. */
export const evaluatedValues = ({ matched, error, summary, plan }: Evaluated) => ({
    matched,
    error,
    trigger_summary: summary,
    run_plan: plan,
    finished_at: plan === null ? Date.now() : null,
})

/** What `onRun` gets of the record. */
type EndedRecord = Pick<RunOutcome, 'record' | 'cutFields'>

/**
 * Tells the trigger of a run that ended. An error in its function does not change the run. `recordOf` reads the row, which
 * can be large, so it runs only for a trigger that listens.
 */
export async function tellRunEnded(
    { entry, trigger }: Subject['trigger'],
    rule: Pick<Rule, 'id' | 'name'>,
    run: Pick<Run, 'matched'> & { failed: boolean },
    recordOf: () => EndedRecord | Promise<EndedRecord>,
    { log }: EngineServer
): Promise<void> {
    const onRun = entry.triggerParts.get(trigger.id)?.onRun
    if (onRun === undefined) return
    const outcome = {
        rule: { id: rule.id, name: rule.name },
        ...(await recordOf()),
        matched: run.matched === true,
        failed: run.failed,
    }
    try {
        await onRun(outcome, { db: entry.parts.server.db })
    } catch (error) {
        log.error('automation.on_run', 'the trigger could not handle the end of a run', {
            ruleId: rule.id,
            ...kindOfError(error),
        })
    }
}

/** The record with all its fields, for `onRun`. The values that the plan has are there when the row is gone. */
export async function recordOfRun(
    { entry }: Subject['trigger'],
    run: Run,
    plan: RunPlan | null
): Promise<EndedRecord> {
    const { collection, record_id } = run
    if (!collection || !record_id) return { record: null, cutFields: [] }
    const stored = await storedRow(entry, collection, record_id)
    if (stored !== null || plan === null) return { record: stored, cutFields: [] }
    return { record: visibleRecord(run, plan), cutFields: cutFieldsOf(plan.fields) }
}
