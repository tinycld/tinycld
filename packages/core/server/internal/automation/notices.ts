// What `onRun` of a trigger hears of the runs that ended. The notice is a job that is made in the transaction that ends
// the run, so a stop of the server loses none. The job can run again, so a notice comes at least one time.

import type { Db, Tx } from 'ferrobase:server'
import { cutText } from '@tinycld/core/server/internal/automation/cut-text'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { storedRow } from '@tinycld/core/server/internal/automation/evaluate-rule'
import { PACKAGE_TIME } from '@tinycld/core/server/internal/automation/limits'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import type { Row, RunOutcome } from '@tinycld/core/server/internal/automation/parts'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { withinTime } from '@tinycld/core/server/internal/time-limit'

export const NOTICE_JOB = 'automation-on-run'
export const NOTICE_ATTEMPTS = 5

/**
 * A job has at most 256 KiB, and a job that cannot be made rolls back the end of the run. One transaction has at most
 * `MAX_RUNS` notices, whose names take 40 KiB at most as JSON: this leaves room for the record.
 */
const MAX_RECORD_BYTES = 180 * 1024
/** A person chooses the name of a rule, so it can be of any size. The job reads a longer one from the rule. */
const NAME = { characters: 200, bytes: 200 }

/** One run that ended. */
export type Notice = Omit<RunOutcome, 'record' | 'cutFields'>

/** `isNameCut`: the job has only the start of the name. */
type QueuedNotice = Notice & { isNameCut: boolean }

/** `cutAtEvent` names the values at the event that have only their start in the job. */
type QueuedRecord = NoticeRecord & { cutAtEvent: readonly string[] }

export interface NoticeRecord {
    collection: string
    id: string
    /** The values at the event, which go over those of the row. */
    atEvent: Readonly<Record<string, unknown>> | null
    /** What `onRun` gets when the row is gone. */
    gone: Pick<RunOutcome, 'record' | 'cutFields'> | null
    /** No job can read the row, so `onRun` gets `gone`. */
    isTooLarge?: boolean
}

export interface NoticePayload {
    triggerRef: string
    /** Null for a run with no record. */
    record: QueuedRecord | null
    notices: QueuedNotice[]
}

type Trigger = NonNullable<ReturnType<typeof findTrigger>>

const fits = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)).length <= MAX_RECORD_BYTES

/** The record with less of its texts, until it fits in a job. `cutFields` names each one that lost its end. */
function fittedRecord(gone: NonNullable<NoticeRecord['gone']>): NonNullable<NoticeRecord['gone']> {
    const { record, cutFields } = gone
    if (record === null || fits(record)) return gone
    for (let maxBytes = 32 * 1024; maxBytes >= 1; maxBytes = Math.floor(maxBytes / 2)) {
        const cut = new Set(cutFields)
        const values = Object.entries(record).map(([key, value]) => {
            if (key === 'id' || typeof value !== 'string') return [key, value]
            const start = cutText(value, maxBytes)
            if (start.length === value.length) return [key, value]
            cut.add(key)
            return [key, `${start}…`]
        })
        const fitted: Row = { ...Object.fromEntries(values), id: record.id }
        if (fits(fitted)) return { record: fitted, cutFields: [...cut] }
    }
    // Values that are no texts, such as long lists
    return { record: { id: record.id }, cutFields: Object.keys(record).filter(key => key !== 'id') }
}

/** The record of the job, with its values cut to the room that a job has. */
function queuedRecord({ atEvent, gone, ...record }: NoticeRecord): QueuedRecord {
    const event = atEvent && fittedRecord({ record: { ...atEvent, id: record.id }, cutFields: [] })
    return {
        ...record,
        atEvent: event?.record ?? null,
        cutAtEvent: event?.cutFields ?? [],
        gone: gone && fittedRecord(gone),
    }
}

/**
 * Makes the job of the notices of one transaction. Call it in the transaction that ends the runs. It makes none for a
 * trigger with no `onRun`.
 */
export async function enqueueNotices(
    { ref, entry, trigger }: Trigger,
    record: NoticeRecord | null,
    notices: readonly Notice[],
    jobs: EngineServer['jobs']
) {
    if (notices.length === 0 || entry.triggerParts.get(trigger.id)?.onRun === undefined) return
    const payload: NoticePayload = {
        triggerRef: ref,
        record: record && queuedRecord(record),
        notices: notices.map(notice => {
            const { id, name } = notice.rule
            const start = fitText(name, NAME)
            return { ...notice, rule: { id, name: start }, isNameCut: start !== name }
        }),
    }
    await jobs.enqueue(NOTICE_JOB, payload)
}

/** The record with all its fields. The values of the job are there when the row is gone. */
async function recordOf(
    { entry }: Trigger,
    record: QueuedRecord | null
): Promise<Pick<RunOutcome, 'record' | 'cutFields'>> {
    if (record === null) return { record: null, cutFields: [] }
    const { collection, id, atEvent, cutAtEvent, gone, isTooLarge } = record
    const stored = isTooLarge ? null : await storedRow(entry, collection, id)
    if (stored !== null) {
        // The values of the job that are cut must not go over the full ones of the row
        const exact = cutAtEvent.length === 0 ? atEvent : null
        return { record: { ...stored, ...exact, id }, cutFields: [] }
    }
    const base = gone?.record ?? null
    if (base === null && atEvent === null) return { record: null, cutFields: [] }
    // A value at the event goes over the one of the plan, so only its own cut counts
    const ofPlan = (gone?.cutFields ?? []).filter(key => !(atEvent && key in atEvent))
    const ofEvent = cutAtEvent.filter(key => (atEvent && key in atEvent) || !(base && key in base))
    return { record: { ...base, ...atEvent, id }, cutFields: [...ofPlan, ...ofEvent] }
}

/**
 * Makes the notice of a run that ended without a read of the run or the rule, because one of them can fill the memory.
 * The rule can have another trigger since the run, and one of another collection must not hear of the record. So the
 * trigger gets only the id of the record.
 */
export async function noticeUnread(
    tx: Pick<Tx, 'aggregate'>,
    runId: string,
    jobs: EngineServer['jobs']
) {
    // An aggregate takes two fields at most
    const ofRun = async (groupBy: ('rule' | 'collection' | 'record_id')[]) => {
        const [run] = await tx.aggregate('core/rule_runs', {
            where: { id: { _eq: runId } },
            groupBy,
            measures: [{ fn: 'count', as: 'runs' }],
        })
        return (run?.group ?? []).map(value => (value === null ? '' : String(value)))
    }
    const [ruleId] = await ofRun(['rule'])
    if (!ruleId) return
    const [collection, recordId] = await ofRun(['collection', 'record_id'])
    const [rule] = await tx.aggregate('core/rules', {
        where: { id: { _eq: ruleId } },
        groupBy: ['trigger_ref'],
        measures: [{ fn: 'count', as: 'rules' }],
    })
    const trigger = findTrigger(String(rule?.group[0] ?? ''))
    if (trigger === undefined) return
    const ofTrigger = 'collection' in trigger.trigger ? trigger.trigger.collection : null
    if (ofTrigger !== (collection || null)) return
    if (trigger.entry.triggerParts.get(trigger.trigger.id)?.onRun === undefined) return
    const fields = Object.keys(trigger.entry.parts.schema[collection ?? '']?.fields ?? {})
    const ofRecord = (address: string, id: string): QueuedRecord => ({
        collection: address,
        id,
        atEvent: null,
        cutAtEvent: [],
        gone: { record: { id }, cutFields: fields },
        // Not known here, and a job that cannot read the row would tell nobody
        isTooLarge: true,
    })
    const outcome = { runId, matched: true, failed: true, limitReached: false }
    const payload: NoticePayload = {
        triggerRef: trigger.ref,
        record: collection && recordId ? ofRecord(collection, recordId) : null,
        // The job of the notice reads the name
        notices: [{ ...outcome, rule: { id: ruleId, name: '' }, isNameCut: true }],
    }
    await jobs.enqueue(NOTICE_JOB, payload)
}

/** Only the name: a rule can be too large to read. */
async function nameOf(ruleId: string, db: Pick<Db, 'aggregate'>) {
    const [rule] = await db.aggregate('core/rules', {
        where: { id: { _eq: ruleId } },
        groupBy: ['name'],
        measures: [{ fn: 'count', as: 'rules' }],
    })
    return rule && { name: String(rule.group[0]) }
}

/**
 * The job of `enqueueNotices`. An error in the function of a package, or a call that does not end in time, does not stop
 * the other notices. A notice that failed gets a job of its own, and a job with one notice runs again: so the calls that
 * worked do not repeat, and each notice has all the attempts.
 */
export async function runNotices(
    payload: NoticePayload,
    db: Db,
    { jobs, log }: Pick<EngineServer, 'jobs' | 'log'>
) {
    const end = Date.now() + JOB_TIME
    const trigger = findTrigger(payload.triggerRef)
    const onRun = trigger?.entry.triggerParts.get(trigger.trigger.id)?.onRun
    if (trigger === undefined || onRun === undefined) return
    const ofRecord = await recordOf(trigger, payload.record)
    for (const [index, { isNameCut, ...notice }] of payload.notices.entries()) {
        // Else a job with many slow calls would run again from the first one, and never tell the last ones. The key
        // names the start: a new attempt can stop at another notice
        if (index > 0 && Date.now() >= end) {
            const rest: NoticePayload = { ...payload, notices: payload.notices.slice(index) }
            await db.transaction(() => jobs.enqueue(NOTICE_JOB, rest), {
                key: `notices-of-run-${notice.runId}`,
            })
            return
        }
        // The rule can be gone, and then only the start of the name is left
        const named = { ...notice.rule, ...(isNameCut && (await nameOf(notice.rule.id, db))) }
        try {
            const outcome = { ...notice, rule: named, ...ofRecord }
            await withinTime(PACKAGE_TIME, () =>
                onRun(outcome, { db: trigger.entry.parts.server.db })
            )
        } catch (error) {
            log.error('automation.on_run', 'the trigger could not handle the end of a run', {
                ruleId: notice.rule.id,
                ...kindOfError(error),
            })
            if (payload.notices.length === 1) throw error
            const alone: NoticePayload = { ...payload, notices: [{ ...notice, isNameCut }] }
            await db.transaction(() => jobs.enqueue(NOTICE_JOB, alone), {
                key: `notice-alone-${notice.runId}`,
            })
        }
    }
}
