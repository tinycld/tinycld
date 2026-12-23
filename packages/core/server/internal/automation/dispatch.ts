// The job that starts the rules of a trigger for the changes of a hook.

import type { Db, Tx } from 'ferrobase:server'
import { conditionTime, OWNER_TIME } from '@tinycld/core/server/internal/automation/condition-time'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    accessOf,
    countFailedEvaluation,
    type Evaluated,
    ended,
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
    placeInGroup,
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
export const DISPATCH_ATTEMPTS = 5
const NOT_FINISHED = 'The server could not finish this rule in time.'

/** What each change of a job needs. */
interface Dispatch {
    trigger: Subject['trigger']
    /** All the groups of the trigger, in their order. */
    groups: readonly RuleGroup[]
    payload: DispatchPayload
    /** When the job starts no more work. */
    end: number
    /** 1 for the first time that the job runs. */
    attempt: number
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
    /** The place where a next job goes on, when rules remain. */
    handOverAfter?: Place
    /** The place is inside the rules of a person, whose conditions used this time. */
    usedTime?: number
}

/**
 * How many rules an attempt takes. A transaction that takes too long would take as long in the next attempt, and no
 * rule of the event would ever run. So each attempt takes a quarter of the one before it, down to one rule.
 */
const roomOf = ({ room = MAX_RUNS }: EventChange, attempt: number) =>
    Math.max(1, Math.floor(room / 4 ** (attempt - 1)))

/** What the conditions of the person of the group used in an earlier job. */
const usedTimeOf = ({ after, cut }: EventChange, place: Place) =>
    after?.scope === 'personal' && place.scope === 'personal' && after.owner === place.owner
        ? (cut?.usedTime ?? 0)
        : 0

/** Evaluates the groups until the job has no more time or the transaction has no more room. */
async function evaluatePart(
    groups: readonly RuleGroup[],
    subject: Subject,
    change: EventChange,
    room: number,
    end: number,
    db: Db,
    server: EngineServer
): Promise<Part> {
    const runs: Part['runs'] = []
    let last: Place | undefined
    for (const { place, rules } of groups) {
        const isFull = runs.length + rules.length > room
        // The first group always runs, so the jobs come to an end
        if (last !== undefined && (isFull || Date.now() >= end)) {
            return { runs, handOverAfter: last }
        }
        const isPersonal = place.scope === 'personal'
        const spent = { ms: usedTimeOf(change, place) }
        const sharedTime = isPersonal ? conditionTime(OWNER_TIME, spent) : undefined
        last = place
        let isStopped = false
        // The rules of a person share a time and a stop, and their actions go in one order. So the first attempt never
        // cuts them (`RULES_OF_PERSON`), and a smaller one gives all three to the next job.
        const taken = rules.slice(0, room)
        for (const rule of taken) {
            const run = await evaluate(rule, subject, db, server, sharedTime)
            if (run === null) continue
            runs.push({ rule, run })
            if (run.plan === null || !rule.stop_processing) continue
            if (!isPersonal) return { runs }
            // One event can belong to many users, and nobody stops the rules of another one
            isStopped = true
            break
        }
        const lastTaken = taken.at(-1)
        if (!isStopped && lastTaken !== undefined && taken.length < rules.length) {
            const handOverAfter = placeInGroup(place, lastTaken)
            return { runs, handOverAfter, usedTime: spent.ms }
        }
    }
    return { runs }
}

/**
 * The part of the last attempt: the next rule gets a run with an error, so that a person sees it, and a new job takes
 * the rules after it. It does not evaluate the rule, which can be what ends each attempt.
 */
async function giveUp(
    groups: readonly RuleGroup[],
    event: Omit<Subject, 'owners'>,
    record: Row,
    change: EventChange,
    db: Db,
    { log }: EngineServer
): Promise<Part> {
    const { trigger } = event
    const [next] = groups
    if (next === undefined) return { runs: [] }
    const ids = { trigger: trigger.ref, record: record.id }
    // Before all other work. When this attempt fails too, the rules get no run, and this line is all that says it
    log.error('automation.dispatch', 'the rules of an event could not start', {
        ...ids,
        nextRule: next.rules[0]?.id,
        waitingRules: groups.reduce((sum, { rules }) => sum + rules.length, 0),
    })
    let remaining = groups
    let owners: ReadonlySet<string> = new Set()
    if (next.place.scope === 'personal') {
        try {
            owners = await ownersOf(trigger, record, trigger.entry.parts.server.db)
        } catch (error) {
            // Nobody knows who may hear of the event
            log.error('automation.dispatch', 'the owners of an event are not known', {
                ...ids,
                ...kindOfError(error),
            })
            return { runs: [] }
        }
        remaining = ofOwners(groups, owners)
    }
    const [group, ...others] = remaining
    const [rule, ...rest] = group?.rules ?? []
    if (group === undefined || rule === undefined) return { runs: [] }

    const isCut = rest.length > 0
    const access = await accessOf(rule, { ...event, owners }, db)
    const run = ended({ error: NOT_FINISHED, isFailure: true })
    return {
        runs: access === null ? [] : [{ rule, run }],
        ...((isCut || others.length > 0) && {
            handOverAfter: isCut ? placeInGroup(group.place, rule) : group.place,
        }),
        ...(isCut && { usedTime: usedTimeOf(change, group.place) }),
    }
}

const ofOwners = (groups: readonly RuleGroup[], owners: ReadonlySet<string>) =>
    groups.filter(({ place }) => place.scope === 'org' || owners.has(place.owner))

/** The record of the change with its values at the event, or null when they are lost. */
async function recordOf(change: EventChange, { trigger }: Dispatch, server: EngineServer) {
    const { id, collection, operation, snapshot, after } = change
    const stored = operation === 'delete' ? null : await storedRow(trigger.entry, collection, id)
    if (stored === null && snapshot === null) {
        // It was too large for the job, and the row is gone. With `after`, the rules up to that place have their runs
        server.log.warn('automation.dispatch', 'the values of an event are lost', {
            trigger: trigger.ref,
            record: id,
            after: after ?? null,
        })
        return null
    }
    // The rules see the values at the event, also when another write changed the row since then
    const record: Row = { ...stored, ...snapshot, id }
    return record
}

async function partOf(
    change: EventChange,
    record: Row,
    { trigger, groups, payload, end, attempt }: Dispatch,
    db: Db,
    server: EngineServer
): Promise<Part> {
    const event = {
        trigger,
        record,
        isDeleted: change.operation === 'delete',
        changed: change.changed,
        depth: payload.depth,
        evenIfOff: false,
    }
    const remaining = groupsAfter(groups, change.after)
    if (attempt >= DISPATCH_ATTEMPTS) {
        return giveUp(remaining, event, record, change, db, server)
    }
    const { db: ofPackage } = trigger.entry.parts.server
    if (!(await isEvent(trigger, record, ofPackage))) return { runs: [] }
    const owners = await ownersOf(trigger, record, ofPackage)
    const subject: Subject = { ...event, owners }
    const room = roomOf(change, attempt)
    return evaluatePart(ofOwners(remaining, owners), subject, change, room, end, db, server)
}

/** What a next job gets, and the runs whose actions start now. */
function nextOf(
    { cut: before, room: _room, after: _after, ...event }: EventChange,
    { handOverAfter, usedTime }: Part,
    runIds: readonly string[],
    room: number
) {
    const waiting = [...(before?.runIds ?? []), ...runIds]
    const isCut = usedTime !== undefined
    const rest: EventChange | null = handOverAfter
        ? {
              ...event,
              after: handOverAfter,
              // The size that worked, so that the next job does not fail first
              ...(room < MAX_RUNS && { room }),
              ...(isCut && { cut: { runIds: waiting, usedTime } }),
          }
        : null
    return { rest, started: isCut ? [] : waiting }
}

/**
 * Starts the rules for a change. When there are too many for one job, a next job goes on with this change. It does not
 * wait for the actions of this part.
 */
async function dispatchChange(
    change: EventChange,
    index: number,
    given: Dispatch,
    db: Db,
    server: EngineServer
) {
    const { id, collection } = change
    const { trigger, payload, attempt } = given
    const record = await recordOf(change, given, server)
    const part = record === null ? { runs: [] } : await partOf(change, record, given, db, server)
    const { runs, handOverAfter }: Part = part
    // Also with no rule left, the runs that wait must start
    if (runs.length === 0 && handOverAfter === undefined && change.cut === undefined) return
    // After a rule with an error, the others can be fast again
    const room = attempt >= DISPATCH_ATTEMPTS ? MAX_RUNS : roomOf(change, attempt)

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
            await countFailedEvaluation(tx, rule.id, run, server)
        }
        const { rest, started } = nextOf(change, part, runIds, room)
        const step: StepPayload = { runIds: started, action: 0 }
        if (started.length > 0) await server.jobs.enqueue(STEP_JOB, step)
        if (rest !== null) {
            const changes = JSON.stringify([rest])
            await server.jobs.enqueue(DISPATCH_JOB, { ...payload, changes })
        }
        isWritten = true
    }
    await db.transaction(write, { key: runsKey(index) })
    // The last attempt calls no function of a package that it does not need: one that does not end would stop it too
    if (!isWritten || attempt >= DISPATCH_ATTEMPTS) return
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
    // The runs that wait for the other rules of a person must start, also when all the rules are gone
    if (groups.length === 0 && !changes.some(({ cut }) => cut !== undefined)) return
    const given: Dispatch = { trigger, groups, payload, end, attempt }

    let failure: { error: unknown } | undefined
    // A change that no attempt reached did not fail: it gets the attempts of a new job
    let isGivenUp = false
    for (const [index, change] of changes.entries()) {
        // Each job starts one change at least, so the jobs come to an end
        const isLate = isGivenUp || Date.now() >= end
        if (index > 0 && (await handOver(payload, changes, index, isLate, db, server))) break
        try {
            // Else a slow change takes the time of the others again in each attempt, and they never get their runs
            if (attempt > 1 && (await hasRuns(index, db))) continue
            isGivenUp = attempt >= DISPATCH_ATTEMPTS
            await dispatchChange(change, index, given, db, server)
        } catch (error) {
            // The other changes have their runs now. The job then runs again for this one.
            failure ??= { error }
        }
    }
    if (failure) throw failure.error
}
