// The job that starts the rules of a trigger for the changes of a hook.

import type { Db, Tx } from 'ferrobase:server'
import { conditionTime, OWNER_TIME } from '@tinycld/core/server/internal/automation/condition-time'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import {
    countSlowRun,
    type Evaluated,
    evaluate,
    evaluatedValues,
    isEvent,
    ownersOf,
    type Subject,
    storedRow,
    tellRunEnded,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import {
    DISPATCH_JOB,
    type DispatchPayload,
    type EngineServer,
    type EventChange,
} from '@tinycld/core/server/internal/automation/on-changes'
import type { Row } from '@tinycld/core/server/internal/automation/parts'
import {
    groupsAfter,
    groupsOf,
    type Place,
    type RuleGroup,
} from '@tinycld/core/server/internal/automation/rule-groups'
import {
    JOB_TIME,
    MAX_RUNS,
    type Rule,
    STEP_JOB,
    type StepPayload,
} from '@tinycld/core/server/internal/automation/runs'

const MAX_CHANGES = 50

/** What each change of a job needs. */
interface Dispatch {
    trigger: Subject['trigger']
    /** All the groups of the trigger, in their order. */
    groups: readonly RuleGroup[]
    payload: DispatchPayload
    /** When the job starts no more work. */
    end: number
}

const runsKey = (index: number) => `runs-of-change-${index}`

/** Whether an attempt before this one wrote the runs of the change, with the job for its rest. */
async function hasRuns(index: number, db: Db) {
    let isFree = false
    // With a stored answer, the function does not run. Its error undoes the transaction, so the key stays free.
    const look = () => {
        isFree = true
        throw new Error('the change has no runs yet')
    }
    try {
        await db.transaction(look, { key: runsKey(index) })
    } catch (error) {
        if (!isFree) throw error
    }
    return !isFree
}

interface Part {
    runs: { rule: Rule; run: Evaluated }[]
    /** The last group of the part, when groups remain for a next job. */
    handOverAfter?: Place
}

/** Evaluates the groups until the job has no more time or the transaction has no more room. */
async function evaluatePart(
    groups: readonly RuleGroup[],
    subject: Subject,
    end: number,
    db: Db,
    server: EngineServer
): Promise<Part> {
    const runs: Part['runs'] = []
    let last: Place | undefined
    for (const { place, rules } of groups) {
        // One group is never too much: a save refuses more rules of one person (`RULES_OF_PERSON`)
        const isFull = runs.length + rules.length > MAX_RUNS
        // The first group always runs, so the jobs come to an end
        if (last !== undefined && (isFull || Date.now() >= end)) {
            return { runs, handOverAfter: last }
        }
        last = place
        const sharedTime = place.scope === 'personal' ? conditionTime(OWNER_TIME) : undefined
        for (const rule of rules) {
            const run = await evaluate(rule, subject, db, server, sharedTime)
            if (run === null) continue
            runs.push({ rule, run })
            if (run.plan === null || !rule.stop_processing) continue
            if (place.scope === 'org') return { runs }
            // One event can belong to many users, and nobody stops the rules of another one
            break
        }
    }
    return { runs }
}

/**
 * Starts the rules for a change. When there are too many for one job, a next job goes on with this change. It does not
 * wait for the actions of this part.
 */
async function dispatchChange(
    change: EventChange,
    index: number,
    { trigger, groups, payload, end }: Dispatch,
    db: Db,
    server: EngineServer
) {
    const { id, collection, operation, snapshot, changed, after } = change
    const isDeleted = operation === 'delete'
    const stored = isDeleted ? null : await storedRow(trigger.entry, collection, id)
    if (stored === null && snapshot === null) {
        // It was too large for the job, and the row is gone. With `after`, the rules up to that place have their runs
        server.log.warn('automation.dispatch', 'the values of an event are lost', {
            trigger: trigger.ref,
            record: id,
            after: after ?? null,
        })
        return
    }
    // The rules see the values at the event, also when another write changed the row since then
    const record: Row = { ...stored, ...snapshot, id }

    const { db: ofPackage } = trigger.entry.parts.server
    if (!(await isEvent(trigger, record, ofPackage))) return
    const owners = await ownersOf(trigger, record, ofPackage)
    const event = { trigger, record, isDeleted, changed, owners }
    const subject: Subject = { ...event, depth: payload.depth, evenIfOff: false }

    const concerned = groupsAfter(groups, after).filter(
        ({ place }) => place.scope === 'org' || owners.has(place.owner)
    )
    const { runs, handOverAfter } = await evaluatePart(concerned, subject, end, db, server)
    if (runs.length === 0 && handOverAfter === undefined) return

    let isWritten = false
    // The key is of this job: when it runs again, the transaction does not run a second time. The next job is in it too,
    // so also an attempt that is slower or faster makes no run two times, and leaves no group out.
    const write = async (tx: Tx) => {
        const runIds: string[] = []
        for (const { rule, run } of runs) {
            const row = await tx.create('core/rule_runs', {
                rule: rule.id,
                fired_at: Date.now(),
                results: [],
                collection,
                record_id: id,
                ...evaluatedValues(run),
            })
            if (run.plan !== null) runIds.push(row.id)
            await countSlowRun(tx, rule.id, run, server)
        }
        const step: StepPayload = { runIds, action: 0 }
        if (runIds.length > 0) await server.jobs.enqueue(STEP_JOB, step)
        if (handOverAfter !== undefined) {
            const rest = JSON.stringify([{ ...change, after: handOverAfter }])
            await server.jobs.enqueue(DISPATCH_JOB, { ...payload, changes: rest })
        }
        isWritten = true
    }
    await db.transaction(write, { key: runsKey(index) })
    if (!isWritten) return
    for (const { rule, run } of runs) {
        if (run.plan !== null) continue
        const { matched, error } = run
        await tellRunEnded(
            trigger,
            rule,
            { matched, error, failed: error !== null, record },
            server
        )
    }
}

/** The hook of a write of many records makes large jobs, and one job has only 10 s. */
async function split(
    payload: DispatchPayload,
    changes: readonly EventChange[],
    { jobs }: EngineServer
) {
    for (let start = 0; start < changes.length; start += MAX_CHANGES) {
        const part = JSON.stringify(changes.slice(start, start + MAX_CHANGES))
        await jobs.enqueue(DISPATCH_JOB, { ...payload, changes: part })
    }
}

/**
 * True when the job has no more time: a new job then has the changes from `index` on.
 *
 * Each answer has a key, also a "no". A job that runs again can be slower or faster than before. With the same answers
 * it stops at the same change, so no change is in two jobs.
 */
function handOver(
    payload: DispatchPayload,
    changes: readonly EventChange[],
    index: number,
    isLate: boolean,
    db: Db,
    { jobs }: EngineServer
) {
    const handRest = async () => {
        if (!isLate) return false
        const rest = JSON.stringify(changes.slice(index))
        await jobs.enqueue(DISPATCH_JOB, { ...payload, changes: rest })
        return true
    }
    return db.transaction(handRest, { key: `hand-over-before-${index}` })
}

/** The job that starts the rules of a trigger for some changes. It is safe to run again. */
export async function dispatch(
    payload: DispatchPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const end = Date.now() + JOB_TIME
    const { triggerRef, sourceRule } = payload
    const trigger = findTrigger(triggerRef)
    if (trigger === undefined) return
    const changes = JSON.parse(payload.changes) as EventChange[]
    if (changes.length > MAX_CHANGES) {
        await db.transaction(() => split(payload, changes, server), { key: 'split-the-changes' })
        return
    }
    const found = await db.find('core/rules', {
        where: { _and: [{ trigger_ref: { _eq: triggerRef } }, { enabled: { _eq: true } }] },
    })
    // A rule does not start itself
    const groups = groupsOf(found.filter(({ id }) => id !== sourceRule))
    if (groups.length === 0) return
    const given: Dispatch = { trigger, groups, payload, end }

    let failure: { error: unknown } | undefined
    for (const [index, change] of changes.entries()) {
        // Each job starts one change at least, so the jobs come to an end
        const isLate = Date.now() >= end
        if (index > 0 && (await handOver(payload, changes, index, isLate, db, server))) break
        try {
            // Else a slow change takes the time of the others again in each attempt, and they never get their runs
            if (attempt > 1 && (await hasRuns(index, db))) continue
            await dispatchChange(change, index, given, db, server)
        } catch (error) {
            // The other changes have their runs now. The job then runs again for this one.
            failure ??= { error }
        }
    }
    if (failure) throw failure.error
}
