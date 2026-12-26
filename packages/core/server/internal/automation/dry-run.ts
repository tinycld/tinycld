// The test of conditions that are not saved yet, on the newest records of the trigger. It runs no action and writes no
// row.
//
// It reads as the caller, also for a rule of the organization. Such a rule sees more than one person: a run of it can
// match a record, or have a field, that the test does not show to an admin.

import { type Address, log, reject, type Where } from 'ferrobase:server'
import {
    callArguments,
    refuseGuest,
    refuseNoManager,
} from '@tinycld/core/server/internal/automation/call-checks'
import { exposedFields, ownerFieldOf } from '@tinycld/core/server/internal/automation/checks'
import {
    conditionTime,
    DRY_RUN_TIME,
} from '@tinycld/core/server/internal/automation/condition-time'
import type { TestConditions } from '@tinycld/core/server/internal/automation/entries'
import { isReadTooLarge, kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    BAD_VALUES,
    dynamicFields,
    isEvent,
    ownersOf,
    plannedFields,
    summaryOf,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import type { Row } from '@tinycld/core/server/internal/automation/parts'
import {
    checkConditions,
    checkTrigger,
    knownTrigger,
    noRecord,
    parsed,
    unknownTrigger,
} from '@tinycld/core/server/internal/automation/rule-checks'
import { newTurn } from '@tinycld/core/server/internal/new-turn'
import type { DryRunMatch, DryRunResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import {
    evaluateConditions,
    TooSlowError,
} from '@tinycld/core/shared/internal/lib/automation/evaluate'
import {
    conditionsAstSchema,
    triggerConfigSchema,
} from '@tinycld/core/shared/internal/lib/automation/schemas'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MAX_RECORDS = 50
/** An answer of more than 1 MiB is refused, and a field can hold the text of a mail. */
const MAX_TEXT = 200
const TOO_SLOW = 'This test takes too long. Use fewer conditions.'

const requestSchema = z.object({
    trigger: z.string(),
    triggerConfig: z.unknown().optional(),
    conditions: z.unknown(),
    scope: z.enum(['personal', 'org']).default('personal'),
})

/** The request, with the checks of a save. The path in a refusal is that of the saved rule. */
function checkedRequest(pkg: string, args: unknown) {
    const { trigger: ref, scope, ...rest } = callArguments(requestSchema, args)
    const trigger = knownTrigger(ref)
    // The caller reads with the access of `pkg`
    if (trigger.entry.pkg !== pkg) throw unknownTrigger()
    const config = parsed(triggerConfigSchema, rest.triggerConfig ?? {}, 'trigger_config')
    checkTrigger(ref, config)
    const conditions = parsed(conditionsAstSchema, rest.conditions, 'conditions')
    checkConditions(ref, conditions)
    return { trigger, config, conditions, isPersonal: scope === 'personal' }
}

type Test = ReturnType<typeof checkedRequest>
type Context = Parameters<TestConditions>[2]

/** Without a half of a character at the end, which JSON cannot hold. */
const shortText = (value: unknown) =>
    typeof value === 'string' && value.length > MAX_TEXT
        ? [...value.slice(0, 2 * MAX_TEXT)].slice(0, MAX_TEXT).join('')
        : value

/** Runs code of a package. The person gets one text for each error of it. */
async function ofPackage<T>({ trigger }: Test, run: () => T | Promise<T>): Promise<T> {
    try {
        return await run()
    } catch (error) {
        if (error instanceof TooSlowError) throw reject('too_slow', TOO_SLOW)
        log.error('automation.dry_run', 'the trigger could not test its records', {
            trigger: trigger.ref,
            ...kindOfError(error),
        })
        throw reject('values_unavailable', BAD_VALUES)
    }
}

/** The ids of the newest records that the caller can read and that can be the event. */
async function recordsFor(test: Test, { user, db }: Context): Promise<string[]> {
    const { config, isPersonal } = test
    const { entry, trigger } = test.trigger
    if ('synthetic' in trigger) return []
    const given = entry.triggerParts.get(trigger.id)
    const ofConfig = await ofPackage(test, () => given?.dryRunWhere?.(config))
    if (ofConfig === null) return []
    const filters: Record<string, unknown>[] = ofConfig === undefined ? [] : [ofConfig]
    // Else the newest records of other persons could fill the whole test
    const ownerField = ownerFieldOf(entry.parts.schema, trigger)
    if (isPersonal && given?.owners === undefined && ownerField !== undefined) {
        filters.push({ [ownerField]: { _eq: user.id } })
    }
    // Core does not know the fields of the collection
    const where = { _and: filters } as Where<Address>
    const rows = await db.find(trigger.collection as Address, {
        ...(filters.length > 0 && { where }),
        // An id starts with the time when it was made
        orderBy: [{ field: 'id', direction: 'desc' }],
        limit: MAX_RECORDS,
        fields: ['id'],
    })
    return rows.map(({ id }) => id)
}

/**
 * One full record: the functions of the package can read each field. A long mail or note in each of 50 records is more
 * than one read may give. Null for a record that is gone, or that is too large for the server to read: no rule runs when
 * such a record is made or changed, so the test does not count it.
 */
async function readRecord({ trigger: { trigger } }: Test, id: string, { db }: Context) {
    if ('synthetic' in trigger) return null
    try {
        const record: Row | null = await db.get(trigger.collection as Address, id)
        return record
    } catch (error) {
        if (isReadTooLarge(error)) return null
        throw error
    }
}

/** Whether a rule of the caller, or of the organization, runs for the record at all. */
async function isAbout({ trigger, config, isPersonal }: Test, record: Row, { user, db }: Context) {
    if (!(await isEvent(trigger, record, db))) return false
    if (isPersonal && !(await ownersOf(trigger, record, db)).has(user.id)) return false
    const wantsRule = trigger.entry.triggerParts.get(trigger.trigger.id)?.wantsRule
    return wantsRule?.(config, record) !== false
}

async function matchOf(
    { trigger, config, conditions }: Test,
    record: Row,
    { user, db }: Context,
    inTime: ReturnType<typeof conditionTime>
): Promise<DryRunMatch | null> {
    const { entry, trigger: definition } = trigger
    if ('synthetic' in definition) return null
    // The server leaves out the key of a field that the caller may not read
    const visible = exposedFields(entry.parts.schema, definition).filter(({ key }) =>
        Object.hasOwn(record, key)
    )
    const fields = plannedFields(visible, record)
    const dynamic = await dynamicFields(trigger, { db, ownerId: user.id, config, record })
    const values = new Map([...fields, ...dynamic].map(field => [field.key, field]))
    if (!inTime(isLate => evaluateConditions(conditions, values, Date.now(), isLate))) return null
    const summary = Object.entries(summaryOf(fields)).map(([key, value]) => [key, shortText(value)])
    return { id: record.id, summary: Object.fromEntries(summary) }
}

export const dryRun: TestConditions = async (pkg, args, context): Promise<DryRunResponse> => {
    refuseGuest(context.user)
    const test = checkedRequest(pkg, args)
    if (!test.isPersonal) refuseNoManager(context.user)
    if ('synthetic' in test.trigger.trigger) throw noRecord()
    const ids = await recordsFor(test, context)
    const inTime = conditionTime(DRY_RUN_TIME)
    const matches: DryRunMatch[] = []
    let total = 0
    for (const id of ids) {
        const record = await readRecord(test, id, context)
        // The JSON of a large record took a part of the time of this turn
        await newTurn()
        if (record === null) continue
        await ofPackage(test, async () => {
            if (!(await isAbout(test, record, context))) return
            total += 1
            const match = await matchOf(test, record, context, inTime)
            if (match !== null) matches.push(match)
        })
    }
    return { total, matches }
}
