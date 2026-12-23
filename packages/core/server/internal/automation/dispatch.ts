// The job that starts the rules of a trigger for the changes of a hook.

import type { Db, Tx } from 'ferrobase:server'
import {
    type ConditionTime,
    conditionTime,
    OWNER_TIME,
} from '@tinycld/core/server/internal/automation/condition-time'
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
    JOB_TIME,
    type Rule,
    STEP_JOB,
    type StepPayload,
} from '@tinycld/core/server/internal/automation/runs'

const MAX_CHANGES = 50

const TIERS = { org: 0, personal: 1 } as const

/** The rules of the organization come first, so that their stop can hold back those of the users. */
const inOrder = (a: Rule, b: Rule) =>
    TIERS[a.scope] - TIERS[b.scope] ||
    (a.position ?? 0) - (b.position ?? 0) ||
    (a.id < b.id ? -1 : 1)

const runsKey = (index: number) => `runs-of-change-${index}`

/** Whether an attempt before this one wrote the runs of the change. */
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

async function dispatchChange(
    { id, collection, operation, snapshot, changed }: EventChange,
    index: number,
    trigger: Subject['trigger'],
    rules: readonly Rule[],
    depth: number,
    db: Db,
    server: EngineServer
) {
    const isDeleted = operation === 'delete'
    const stored = isDeleted ? null : await storedRow(trigger.entry, collection, id)
    if (stored === null && snapshot === null) {
        // It was too large for the job, and the row is gone
        server.log.warn('automation.dispatch', 'the values of an event are lost', {
            trigger: trigger.ref,
            record: id,
        })
        return
    }
    // The rules see the values at the event, also when another write changed the row since then
    const record: Row = { ...stored, ...snapshot, id }

    const { db: ofPackage } = trigger.entry.parts.server
    if (!(await isEvent(trigger, record, ofPackage))) return
    const owners = await ownersOf(trigger, record, ofPackage)
    const event = { trigger, record, isDeleted, changed, owners }
    const subject: Subject = { ...event, depth, evenIfOff: false }

    const runs: { rule: Rule; run: Evaluated }[] = []
    const stoppedOwners = new Set<string>()
    const timeOfOwner = new Map<string, ConditionTime>()
    for (const rule of rules) {
        const isPersonal = rule.scope === 'personal'
        if (isPersonal && stoppedOwners.has(rule.owner)) continue
        const sharedTime = timeOfOwner.get(rule.owner) ?? conditionTime(OWNER_TIME)
        if (isPersonal) timeOfOwner.set(rule.owner, sharedTime)
        const run = await evaluate(rule, subject, db, server, isPersonal ? sharedTime : undefined)
        if (run === null) continue
        runs.push({ rule, run })
        if (run.plan === null || !rule.stop_processing) continue
        if (rule.scope === 'org') break
        // One event can belong to many users, and nobody stops the rules of another one
        stoppedOwners.add(rule.owner)
    }
    if (runs.length === 0) return

    let isWritten = false
    // The key is of this job: when it runs again, the transaction does not run a second time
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
    const { triggerRef, depth, sourceRule } = payload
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
    const rules = found.filter(({ id }) => id !== sourceRule).sort(inOrder)
    if (rules.length === 0) return

    let failure: { error: unknown } | undefined
    for (const [index, change] of changes.entries()) {
        // Each job starts one change at least, so the jobs come to an end
        const isLate = Date.now() >= end
        if (index > 0 && (await handOver(payload, changes, index, isLate, db, server))) break
        try {
            // Else a slow change takes the time of the others again in each attempt, and they never get their runs
            if (attempt > 1 && (await hasRuns(index, db))) continue
            await dispatchChange(change, index, trigger, rules, depth, db, server)
        } catch (error) {
            // The other changes have their runs now. The job then runs again for this one.
            failure ??= { error }
        }
    }
    if (failure) throw failure.error
}
