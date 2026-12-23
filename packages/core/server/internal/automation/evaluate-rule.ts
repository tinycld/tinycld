// Whether a rule matches an event, and what its run will do. A rule never gets a value here that its owner may not see.

import type { Address, ReadDb } from 'ferrobase:server'
import {
    eventFields,
    exposedFields,
    type NamedField,
    ownerFieldOf,
} from '@tinycld/core/server/internal/automation/checks'
import {
    type Entry,
    type findTrigger,
    secretParamOf,
} from '@tinycld/core/server/internal/automation/entries'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { type Actor, ruleActor } from '@tinycld/core/server/internal/automation/owner'
import type { DynamicField, Row } from '@tinycld/core/server/internal/automation/parts'
import type {
    PlannedField,
    Rule,
    Run,
    RunPlan,
} from '@tinycld/core/server/internal/automation/runs'
import { type RuleActionItem, SAVED_SECRET } from '@tinycld/core/shared/internal/lib/automation/api'
import {
    dateOf,
    evaluateConditions,
    numberOf,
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
}

const NO_CONDITIONS = { match: 'all', groups: [] }
const BAD_CONDITIONS = 'The conditions of this rule are not correct.'
const BAD_ACTIONS = 'The actions of this rule are not correct.'
const BAD_VALUES = 'The values of this event are not available.'

/** The row with all its fields, with the access of the package that has the trigger. */
export async function storedRow(
    { parts }: Entry,
    collection: string,
    id: string
): Promise<Row | null> {
    return await parts.server.db.get(collection as Address, id)
}

/**
 * The declared fields that the rule may see, or null when it may not see the event. A rule of a person sees what the
 * person sees. A rule of the organization sees each declared field.
 */
async function visibleFields(
    { trigger: { entry, trigger }, record, isDeleted, changed }: Subject,
    isPersonal: boolean,
    actor: Actor
): Promise<NamedField[] | null> {
    if (record === null || 'synthetic' in trigger) return []
    const { schema, server } = entry.parts
    const declared = exposedFields(schema, trigger)
    if (!isPersonal) return declared
    // Nobody can read a deleted record, so nothing can say who may see a field with a read rule
    if (isDeleted) return declared.filter(({ shape }) => !shape.hasReadRule)
    const seen = await server.db.as(actor).get(trigger.collection as Address, record.id)
    if (seen === null) return null
    // The server leaves out the key of a field that the user may not read
    const isSeen = (key: string) => Object.hasOwn(seen, key)
    // A run would tell the person that a hidden field changed
    const causes = trigger.watch?.length
        ? changed.filter(key => trigger.watch?.includes(key))
        : changed
    if (causes.length > 0 && !causes.some(isSeen)) return null
    return declared.filter(({ key }) => isSeen(key))
}

/** The value in the form of a record. An answer of a form is a text, also for a number and a date. */
function recordValue({ type, value }: DynamicField) {
    if (value === undefined || value === null || value === '') return null
    if (type === 'number') return numberOf(value)
    if (type === 'date') return typeof value === 'number' ? value : dateOf(value)
    if (type === 'boolean') return value === true || value === 'true'
    return value
}

async function dynamicFields(
    { trigger: { entry, trigger }, record }: Subject,
    ownerId: string | null,
    config: TriggerConfig
): Promise<PlannedField[]> {
    const give = entry.triggerParts.get(trigger.id)?.fields
    if (give === undefined || record === null) return []
    const found = await give({ db: entry.parts.server.db, ownerId, config, record })
    return found.map(field => ({
        key: `fields.${field.key}`,
        label: field.label,
        type: field.type,
        value: recordValue(field),
    }))
}

/** A param that became a secret in an update of its package can still have its text in the rule. */
function withoutSecret(action: RuleActionItem): RuleActionItem {
    const key = secretParamOf(action.ref)
    if (key === undefined || !Object.hasOwn(action.params, key)) return action
    return { ...action, params: { ...action.params, [key]: SAVED_SECRET } }
}

export const ended = (values: Partial<Evaluated>): Evaluated => ({
    matched: false,
    error: null,
    summary: {},
    plan: null,
    ...values,
})

/** What the rule does with the subject. Null when the rule is not about it: then there is no run. */
export async function evaluate(
    rule: Rule,
    subject: Subject,
    db: ReadDb,
    { log }: EngineServer
): Promise<Evaluated | null> {
    const { trigger, record, owners, depth, evenIfOff } = subject
    const isPersonal = rule.scope === 'personal'
    if (record !== null && isPersonal && !owners.has(rule.owner)) return null

    const actor = await ruleActor(db, rule)
    const isRefused = 'refused' in actor
    // Before the functions of the package: also a run with an error tells the owner of the rule about the record
    const visible = isRefused ? [] : await visibleFields(subject, isPersonal, actor)
    if (visible === null) return null

    const config = (rule.trigger_config ?? {}) as TriggerConfig
    const wantsRule = trigger.entry.triggerParts.get(trigger.trigger.id)?.wantsRule
    // An error in the code of a package must not take the event from the other rules
    const failed = (error: unknown) => {
        log.error('automation.values', 'the trigger gave no values', {
            ruleId: rule.id,
            trigger: trigger.ref,
            error: String(error),
        })
        return ended({ error: BAD_VALUES })
    }
    try {
        if (record !== null && wantsRule?.(config, record) === false) return null
    } catch (error) {
        return failed(error)
    }

    if (isRefused) return ended({ error: actor.refused })

    const fields: PlannedField[] = visible.map(({ key, label, shape }) => ({
        key,
        label: label ?? humanizeFieldKey(key),
        type: shape.type,
        value: record?.[key] ?? null,
    }))
    // Without the dynamic values: the answers of a form go away with the submission, and a copy would stay
    const summary = Object.fromEntries(fields.map(({ key, value }) => [key, value]))
    try {
        fields.push(...(await dynamicFields(subject, isPersonal ? rule.owner : null, config)))
    } catch (error) {
        return failed(error)
    }

    const conditions = conditionsAstSchema.safeParse(rule.conditions ?? NO_CONDITIONS)
    if (!conditions.success) return ended({ error: BAD_CONDITIONS, summary })
    const values = record && new Map(fields.map(field => [field.key, field]))
    if (!evaluateConditions(conditions.data, values, Date.now())) return ended({ summary })

    const actions = ruleActionsSchema.safeParse(rule.actions)
    if (!actions.success) return ended({ matched: true, error: BAD_ACTIONS, summary })
    const plan: RunPlan = {
        trigger: trigger.ref,
        owner: rule.owner,
        depth,
        evenIfOff,
        actions: actions.data.map(withoutSecret),
        fields: record && fields,
    }
    return ended({ matched: true, summary, plan })
}

export async function ownersOf(
    { entry, trigger }: Subject['trigger'],
    record: Row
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
        return new Set(await given.owners(ofEvent, { db: parts.server.db }))
    }
    const field = ownerFieldOf(parts.schema, trigger)
    const owner = field === undefined ? undefined : record[field]
    return new Set(typeof owner === 'string' ? [owner] : [])
}

/** What the row of a run has from its evaluation. */
export const evaluatedValues = ({ matched, error, summary, plan }: Evaluated) => ({
    matched,
    error,
    trigger_summary: summary,
    run_plan: plan,
    finished_at: plan === null ? Date.now() : null,
})

/** Tells the trigger of a run that ended. An error in its function does not change the run. */
export async function tellRunEnded(
    { entry, trigger }: Subject['trigger'],
    rule: Rule,
    run: Pick<Run, 'matched' | 'error'> & { failed: boolean; record: Row | null },
    { log }: EngineServer
): Promise<void> {
    const onRun = entry.triggerParts.get(trigger.id)?.onRun
    if (onRun === undefined) return
    const outcome = {
        rule: { id: rule.id, name: rule.name },
        record: run.record,
        matched: run.matched === true,
        failed: run.failed,
    }
    try {
        await onRun(outcome, { db: entry.parts.server.db })
    } catch (error) {
        log.error('automation.on_run', 'the trigger could not handle the end of a run', {
            ruleId: rule.id,
            error: String(error),
        })
    }
}

/** The record with all its fields, for `onRun`. The values that the plan has are there when the row is gone. */
export async function recordOfRun(
    { entry }: Subject['trigger'],
    { collection, record_id }: Run,
    visible: Row | null
): Promise<Row | null> {
    if (!collection || !record_id) return null
    return (await storedRow(entry, collection, record_id)) ?? visible
}
