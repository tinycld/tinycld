// The job that starts the rules of a trigger for the changes of a hook.
//
// The first attempt takes all the changes of the job. From the second one on, each change has a job of its own, so a
// change that fails holds back no other one. The last attempt does no work that can fail again: it only makes jobs for
// the rest and for the error in the history.

import type { Db, Tx } from 'ferrobase:server'
import { conditionTime, OWNER_TIME } from '@tinycld/core/server/internal/automation/condition-time'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    countFailedEvaluation,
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
    FAILED_EVENT_JOB,
    type FailedEventPayload,
    MAX_FAILED_RULES,
} from '@tinycld/core/server/internal/automation/failed-event'
import { storeAnswer, storedAnswer } from '@tinycld/core/server/internal/automation/job-answers'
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
/** The last attempt that evaluates rules. It takes one run, so an error of it is of one rule. */
const LAST_TRY = DISPATCH_ATTEMPTS - 1
/** Less than the 1 s of a transaction, because the time of the next one can differ. */
const WRITE_TIME = 800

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

// The keys of the transactions of a job. A key has at least 16 characters.
const runsKey = (index: number) => `runs-of-change-${index}`
/** Its answer is the first change that a next job has. */
const REST_KEY = 'changes-of-next-job'
/** Its answer is the change that this job keeps. */
const KEPT_KEY = 'one-job-for-each-change'
/** Its answer has the owners of the event. With it, the functions of the package did their work. */
const OWNERS_KEY = 'owners-are-known'
/** Its answer is the rule at which the last try was then, or null after a rule with no run. */
const triedKey = (count: number) => `tried-rule-${String(count).padStart(5, '0')}`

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

/** The room of the next job: larger again when a write of that size has time, from the time of the runs of this one. */
function nextRoom(room: number, runs: number, ms: number) {
    const larger = Math.min(MAX_RUNS, room * 4)
    return runs > 0 && (ms / runs) * larger <= WRITE_TIME ? larger : room
}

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
    { end, attempt }: Dispatch,
    db: Db,
    server: EngineServer
): Promise<Part> {
    const room = roomOf(change, attempt)
    const runs: Part['runs'] = []
    let count = 0
    // Only an answer in the database tells the next attempt of a rule that ended the job
    const setTried = async (ruleId: string | null) => {
        if (attempt === LAST_TRY) await storeAnswer(db, triedKey(count++), ruleId)
    }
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
            await setTried(rule.id)
            const run = await evaluate(rule, subject, db, server, sharedTime)
            if (run === null) {
                // It has no part in what comes now, such as the write
                await setTried(null)
                continue
            }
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

/** What the rules run for, or null when the change is no event of the trigger. */
async function subjectOf(
    change: EventChange,
    given: Dispatch,
    db: Db,
    server: EngineServer
): Promise<(Subject & { record: Row }) | null> {
    const { trigger, groups, payload, attempt } = given
    const { db: ofPackage } = trigger.entry.parts.server
    try {
        const record = await recordOf(change, given, server)
        if (record === null || !(await isEvent(trigger, record, ofPackage))) return null
        const owners = await ownersOf(trigger, record, ofPackage)
        if (attempt > 1) {
            // Only those with a rule: an event can belong to each user
            const known = ofOwners(groups, owners).flatMap(({ place }) =>
                place.scope === 'personal' ? [place.owner] : []
            )
            await storeAnswer(db, OWNERS_KEY, known)
        }
        return {
            trigger,
            record,
            isDeleted: change.operation === 'delete',
            changed: change.changed,
            owners,
            depth: payload.depth,
            evenIfOff: false,
        }
    } catch (error) {
        // The last attempt does not have the error
        if (attempt === LAST_TRY) {
            server.log.error('automation.dispatch', 'nothing says for whom an event is', {
                trigger: trigger.ref,
                record: change.id,
                ...kindOfError(error),
            })
        }
        throw error
    }
}

/** What a next job gets, and the runs whose actions start now. */
function nextOf(
    { cut: before, room: _room, after: _after, ...event }: EventChange,
    { handOverAfter, usedTime }: Omit<Part, 'runs'>,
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

/** Makes the job of the rest and that of the actions. Call it in the transaction of the change. */
async function goOn(
    { rest, started }: ReturnType<typeof nextOf>,
    payload: DispatchPayload,
    { jobs }: EngineServer
) {
    const step: StepPayload = { runIds: started, action: 0 }
    if (started.length > 0) await jobs.enqueue(STEP_JOB, step)
    if (rest !== null) await enqueueChanges([rest], payload, jobs)
}

const enqueueChanges = (
    changes: readonly EventChange[],
    payload: DispatchPayload,
    jobs: EngineServer['jobs']
) => jobs.enqueue(DISPATCH_JOB, { ...payload, changes: JSON.stringify(changes) })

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
    const { trigger, groups, payload, attempt } = given
    const subject = await subjectOf(change, given, db, server)
    const remaining = subject && ofOwners(groupsAfter(groups, change.after), subject.owners)
    const part: Part = remaining
        ? await evaluatePart(remaining, subject, change, given, db, server)
        : { runs: [] }
    const { runs, handOverAfter } = part
    // Also with no rule left, the runs that wait must start
    if (runs.length === 0 && handOverAfter === undefined && change.cut === undefined) return

    let isWritten = false
    // The key is of this job: when it runs again, the transaction does not run a second time. The next job is in it too,
    // so also an attempt that is slower or faster makes no run two times, and leaves no group out.
    const write = async (tx: Tx) => {
        const start = Date.now()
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
        const room = nextRoom(roomOf(change, attempt), runs.length, Date.now() - start)
        await goOn(nextOf(change, part, runIds, room), payload, server)
        isWritten = true
    }
    await db.transaction(write, { key: runsKey(index) })
    if (!isWritten || subject === null) return
    const { record } = subject
    for (const { rule, run } of runs) {
        if (run.plan !== null) continue
        const { matched, error } = run
        const outcome = { matched, error, failed: error !== null, record }
        await tellRunEnded(trigger, rule, outcome, server)
    }
}

/** The rule at which the last try ended, when the try says it. */
async function triedRule(db: Db) {
    let tried: string | null = null
    for (let count = 0; ; count++) {
        const stored = await storedAnswer<string | null>(db, triedKey(count))
        if (stored === null) return tried
        tried = stored.answer
    }
}

/** What does not run for the event, and where a next job goes on. */
interface GivenUp extends Omit<Part, 'runs'> {
    failed: Pick<FailedEventPayload, 'ruleIds' | 'owner' | 'error' | 'isFailure'>
}

/** The rule of the last try gets the error, and the rules after it go on. */
async function giveUpRule(
    groups: readonly RuleGroup[],
    change: EventChange,
    db: Db
): Promise<GivenUp | null> {
    const tried = await triedRule(db)
    const isTried = ({ id }: Rule) => id === tried
    const found = groups.findIndex(({ rules }) => rules.some(isTried))
    // The rule can be gone since then. Or the server stopped between two rules: then the next one gets an error that
    // does not count, so that the jobs come to an end.
    const [group, ...others] = groups.slice(Math.max(0, found))
    if (group === undefined) return null
    const { place, rules } = group
    const at = Math.max(0, rules.findIndex(isTried))
    const rule = rules[at]
    if (rule === undefined) return null
    const isCut = at + 1 < rules.length
    return {
        failed: {
            ruleIds: [rule.id],
            owner: place.scope === 'personal' ? place.owner : null,
            error: 'rule',
            isFailure: found !== -1,
        },
        ...((isCut || others.length > 0) && {
            handOverAfter: isCut ? placeInGroup(place, rule) : place,
        }),
        ...(isCut && { usedTime: usedTimeOf(change, place) }),
    }
}

/**
 * No attempt got an answer of the package, so the event ends. The rules have no fault. A personal rule gets no error:
 * nobody knows who may hear of the event.
 */
const giveUpEvent = (groups: readonly RuleGroup[]): GivenUp => ({
    failed: {
        ruleIds: groups.flatMap(({ place, rules }) =>
            place.scope === 'org' ? rules.map(({ id }) => id) : []
        ),
        owner: null,
        error: 'event',
        isFailure: false,
    },
})

/**
 * The last attempt. It calls no function of a package and writes no run, because one of these ended each attempt before
 * it. In one transaction, which has no hook, it makes the jobs for the rest, for the runs that wait and for the error.
 */
async function giveUp(change: EventChange, given: Dispatch, db: Db, server: EngineServer) {
    const { trigger, groups, payload } = given
    const owners = await storedAnswer<string[]>(db, OWNERS_KEY)
    const all = groupsAfter(groups, change.after)
    const remaining = owners === null ? all : ofOwners(all, new Set(owners.answer))
    const givenUp =
        owners === null ? giveUpEvent(remaining) : await giveUpRule(remaining, change, db)
    const { id, collection, operation, changed } = change
    if (givenUp !== null) {
        server.log.error('automation.dispatch', 'the rules of an event could not start', {
            trigger: trigger.ref,
            record: id,
            nextRule: givenUp.failed.ruleIds[0],
            waitingRules: remaining.reduce((sum, { rules }) => sum + rules.length, 0),
        })
    }
    const write = async () => {
        await goOn(nextOf(change, givenUp ?? {}, [], MAX_RUNS), payload, server)
        if (givenUp === null) return
        const { ruleIds } = givenUp.failed
        for (let start = 0; start < ruleIds.length; start += MAX_FAILED_RULES) {
            const failed: FailedEventPayload = {
                ...givenUp.failed,
                ruleIds: ruleIds.slice(start, start + MAX_FAILED_RULES),
                triggerRef: trigger.ref,
                change: { id, collection, operation, changed },
                firedAt: Date.now(),
            }
            await server.jobs.enqueue(FAILED_EVENT_JOB, failed)
        }
    }
    await db.transaction(write, { key: 'give-up-the-event' })
}

/** The hook of a write of many records makes large jobs, and one job has only 10 s. */
async function split(
    payload: DispatchPayload,
    changes: readonly EventChange[],
    { jobs }: EngineServer
) {
    for (let start = 0; start < changes.length; start += MAX_CHANGES) {
        await enqueueChanges(changes.slice(start, start + MAX_CHANGES), payload, jobs)
    }
}

/** With no rule or no trigger any more, only the runs that wait for the other rules of a person remain. */
async function startWaiting(changes: readonly EventChange[], db: Db, { jobs }: EngineServer) {
    const runIds = changes.flatMap(({ cut }) => cut?.runIds ?? [])
    if (runIds.length === 0) return
    const step: StepPayload = { runIds, action: 0 }
    await db.transaction(() => jobs.enqueue(STEP_JOB, step), { key: 'start-the-waiting-runs' })
}

/**
 * The changes of this attempt, by their index. After a failure, each change gets a job of its own before all other work:
 * one that ends the job would take the others with it.
 */
async function ownChanges(
    changes: readonly EventChange[],
    { payload, attempt }: Dispatch,
    db: Db,
    { jobs }: EngineServer
): Promise<number[]> {
    const all = [...changes.keys()]
    if (all.length === 1) return all
    // Also in a first attempt: Ferrobase does not count one that it ended for another job
    const rest = await storedAnswer<number>(db, REST_KEY)
    const own = all.slice(0, rest?.answer)
    if (attempt === 1) return own
    const stored = await storedAnswer<number>(db, KEPT_KEY)
    if (stored !== null) return [stored.answer]

    const open: number[] = []
    for (const index of own) {
        if ((await storedAnswer(db, runsKey(index))) === null) open.push(index)
    }
    const [kept, ...others] = open
    if (kept === undefined) return []
    const write = async () => {
        for (const index of others) {
            await enqueueChanges(changes.slice(index, index + 1), payload, jobs)
        }
        return kept
    }
    await db.transaction(write, { key: KEPT_KEY })
    return [kept]
}

/** The first attempt, or an attempt with one change. */
async function dispatchAll(
    changes: readonly EventChange[],
    given: Dispatch,
    db: Db,
    server: EngineServer
) {
    const { payload, end, attempt } = given
    let failure: { error: unknown } | undefined
    for (const index of await ownChanges(changes, given, db, server)) {
        const change = changes[index]
        if (change === undefined) continue
        // Each job starts one change at least, so the jobs come to an end
        if (index > 0 && attempt === 1 && Date.now() >= end) {
            const handRest = async () => {
                await enqueueChanges(changes.slice(index), payload, server.jobs)
                return index
            }
            await db.transaction(handRest, { key: REST_KEY })
            break
        }
        if (attempt > 1 && (await storedAnswer(db, runsKey(index))) !== null) continue
        if (attempt >= DISPATCH_ATTEMPTS) {
            await giveUp(change, given, db, server)
            continue
        }
        try {
            await dispatchChange(change, index, given, db, server)
        } catch (error) {
            // The other changes have their runs now. The job then runs again for this one.
            failure ??= { error }
        }
    }
    if (failure) throw failure.error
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
    const changes = JSON.parse(payload.changes) as EventChange[]
    if (trigger === undefined) return startWaiting(changes, db, server)
    if (changes.length > MAX_CHANGES) {
        await db.transaction(() => split(payload, changes, server), { key: 'split-the-changes' })
        return
    }
    try {
        const found = await db.find('core/rules', {
            where: { _and: [{ trigger_ref: { _eq: triggerRef } }, { enabled: { _eq: true } }] },
        })
        // A rule does not start itself
        const groups = groupsOf(found.filter(({ id }) => id !== sourceRule))
        if (groups.length === 0) return await startWaiting(changes, db, server)
        await dispatchAll(changes, { trigger, groups, payload, end, attempt }, db, server)
    } catch (error) {
        // No attempt comes after this one, so this line is all that says it
        if (attempt >= DISPATCH_ATTEMPTS) {
            server.log.error('automation.dispatch', 'the rules of some events do not run', {
                trigger: triggerRef,
                records: changes.map(({ id }) => id),
                waitingRuns: changes.flatMap(({ cut }) => cut?.runIds ?? []),
                ...kindOfError(error),
            })
        }
        throw error
    }
}
