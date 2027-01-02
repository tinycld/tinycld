// The job that starts the rules of a trigger for the changes of a hook.
//
// The first attempt takes all the changes of the job. After a failure, each change gets a job of its own, so a change that
// fails holds back no other one. But this needs one change for which the functions of the package work: when they fail
// for each change, the job stays one job. The attempt `ENDING_ATTEMPT` does no work that can fail again: it only makes
// jobs for the rest and for the error in the history. The job has more attempts than that. They do the same again, with
// the same keys, so a stop of the server or a failed write in one of them loses no rule and makes none two times.

import type { Address, Db, Tx } from 'ferrobase:server'
import {
    BROKEN_TRIGGER_JOB,
    type BrokenTriggerPayload,
} from '@tinycld/core/server/internal/automation/broken-trigger'
import { startChain } from '@tinycld/core/server/internal/automation/chain-order'
import {
    type ConditionTime,
    conditionTime,
    OWNER_TIME,
} from '@tinycld/core/server/internal/automation/condition-time'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import {
    isPassing,
    isReadTooLarge,
    kindOfError,
} from '@tinycld/core/server/internal/automation/error-kind'
import {
    countFailedEvaluation,
    type Evaluated,
    evaluate,
    evaluatedValues,
    isEvent,
    ownersOf,
    recordAtEvent,
    type Subject,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import {
    FAILED_EVENT_JOB,
    type FailedEventPayload,
} from '@tinycld/core/server/internal/automation/failed-event'
import { storeAnswer, storedAnswer } from '@tinycld/core/server/internal/automation/job-answers'
import {
    LARGE_RECORD,
    PACKAGE_TIME,
    PLANS_COST,
} from '@tinycld/core/server/internal/automation/limits'
import { enqueueNotices, type Notice } from '@tinycld/core/server/internal/automation/notices'
import {
    DISPATCH_JOB,
    type DispatchPayload,
    type EngineServer,
    type EventChange,
    eventsOf,
    fieldsOfLarge,
    largeEvent,
    rowsText,
} from '@tinycld/core/server/internal/automation/on-changes'
import type { Row } from '@tinycld/core/server/internal/automation/parts'
import {
    type GroupsReader,
    groupsReader,
    type Place,
    placeInGroup,
    type RuleGroup,
} from '@tinycld/core/server/internal/automation/rule-groups'
import {
    countRules,
    isYounger,
    type RuleCounts,
    type RuleHead,
} from '@tinycld/core/server/internal/automation/rule-reads'
import {
    JOB_TIME,
    MAX_RUNS,
    packageOfTrigger,
    type Rule,
} from '@tinycld/core/server/internal/automation/runs'
import { mayRead } from '@tinycld/core/server/internal/automation/too-large'
import { withinTime } from '@tinycld/core/server/internal/time-limit'
import { LARGEST_SIZE, sizeOf } from '@tinycld/core/shared/internal/lib/automation/rule-size'
import type { RecordTriggerDef } from '@tinycld/core/shared/lib/automation/types'

const MAX_CHANGES = 50
/** From this attempt on, the job only ends the part that it could not do. */
const ENDING_ATTEMPT = 5
/** The server counts an attempt that a stop cut, so the end needs spare ones. */
export const DISPATCH_ATTEMPTS = ENDING_ATTEMPT + 3
/** The last attempt that evaluates rules. It takes one run, so an error of it is of one rule. */
const LAST_TRY = ENDING_ATTEMPT - 1
/**
 * Less than the 1 s of CPU time of a transaction, because the time of the next one can differ. This code can only measure
 * the time of the clock, which is never less.
 */
const WRITE_TIME = 800

/** What each change of a job needs. */
interface Dispatch {
    trigger: Subject['trigger']
    /** How many rules are on for the trigger. */
    counts: RuleCounts
    groupsFor: GroupsReader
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
/** With its answer, the functions of the package worked for a change of the first attempt. */
const WORKS_KEY = 'the-package-works'
/** Its answer is how many changes the first attempt asked the package for, when it worked for none. */
const ASKED_KEY = 'changes-with-no-answer'
/** Its answer has the owners of the event with a rule, or null when it is no event of the trigger. */
const OWNERS_KEY = 'owners-are-known'
/** Its answer is the key in `kv` where the last try writes at which rule it is. */
const TRIED_KEY = 'rule-of-last-try'
const GIVE_UP_KEY = 'give-up-the-event'
const ERROR_KEY = 'error-of-the-end'
/** With its answer, the attempt ended with an error that this code saw, such as that of a slow write. */
const errorKey = (attempt: number) => `error-of-attempt-${attempt}`
/** The longest that `kv` keeps a value: the server can be off for days before the next attempt. */
const TRIED_TTL = 30 * 24 * 60 * 60 * 1000

/** Only in `evaluates` can the rule or its record be what ended the try. After `done`, the rule has no run for the event. */
interface Tried {
    ruleId: string
    step: 'evaluates' | 'reads' | 'writes' | 'done'
    /** The `sizeOf` of the record. The ending attempts do not read the record, which can be too large for them. */
    recordSize: number
}

interface Part {
    /** The name of a rule is empty when no `onRun` gets it. */
    runs: { rule: Pick<Rule, 'id' | 'name'>; run: Evaluated }[]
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

/**
 * The smallest number of rules with which the server ended an attempt before this code saw an error. The memory or the
 * time of the evaluation can be the cause, and the time of a write says nothing about them.
 */
async function tooManyOf(change: EventChange, attempt: number, db: Db) {
    for (let earlier = attempt - 1; earlier >= 1; earlier--) {
        if ((await storedAnswer(db, errorKey(earlier))) === null) return roomOf(change, earlier)
    }
    return change.tooMany
}

/**
 * The room of the next job: larger again when a write of that size has time, from the time of the runs of this one. But
 * never again `tooMany`: else each next job would fail one time first.
 */
function nextRoom(room: number, runs: number, ms: number, tooMany = Number.POSITIVE_INFINITY) {
    const larger = Math.min(MAX_RUNS, room * 4)
    const hasTime = runs > 0 && (ms / runs) * larger <= WRITE_TIME
    return hasTime && larger < tooMany ? larger : room
}

/** What the conditions of the person of the group used in an earlier job. */
const usedTimeOf = ({ after, cut }: EventChange, place: Place) =>
    after?.scope === 'personal' && place.scope === 'personal' && after.owner === place.owner
        ? (cut?.usedTime ?? 0)
        : 0

/** Gives the function that keeps, for the ending attempts, at which rule the last try is. */
async function noteOf({ record }: Subject, db: Db, { kv }: EngineServer) {
    const key = await storeAnswer(db, TRIED_KEY, `automation.tried:${crypto.randomUUID()}`)
    const recordSize = sizeOf(record)
    return (at: Omit<Tried, 'recordSize'>) => {
        const tried: Tried = { ...at, recordSize }
        return kv.set(key, tried, { ttl: TRIED_TTL })
    }
}

/** Reads the full rule and evaluates it. Null when it has no run for the event. */
async function evaluateHead(
    { id, size }: RuleHead,
    subject: Subject,
    db: Db,
    server: EngineServer,
    sharedTime: ConditionTime | undefined,
    at: number | undefined
) {
    const rule = await db.get('core/rules', id)
    // A person can change it after the job read the list
    if (!rule?.enabled || rule.trigger_ref !== subject.trigger.ref) return null
    if (isYounger(rule, at)) return null
    const run = await evaluate(rule, subject, db, server, sharedTime)
    if (run === null) return null
    // The job keeps this for each run until its transaction. So the name, which can be long, is there only for `onRun`,
    // and it counts also with no plan
    const { entry, trigger } = subject.trigger
    const name = entry.triggerParts.get(trigger.id)?.onRun === undefined ? '' : rule.name
    const cost = run.plan === null ? 2 * name.length : (size ?? 0)
    return { rule: { id, name }, run, cost, isStop: run.plan !== null && !!rule.stop_processing }
}

/**
 * Evaluates the groups until the job has no more time, the transaction has no more room, or the runs take too much
 * memory.
 */
async function evaluatePart(
    groups: readonly RuleGroup[],
    subject: Subject,
    change: EventChange,
    { end, attempt, payload }: Dispatch,
    db: Db,
    server: EngineServer
): Promise<Part> {
    const room = roomOf(change, attempt)
    const runs: Part['runs'] = []
    const note = attempt === LAST_TRY ? await noteOf(subject, db, server) : undefined
    let last: Place | undefined
    let keptCost = 0
    for (const { place, rules } of groups) {
        const isFull = runs.length + rules.length > room
        // The first group always runs, so the jobs come to an end
        if (last !== undefined && (isFull || Date.now() >= end)) {
            return { runs, handOverAfter: last }
        }
        const isPersonal = place.scope === 'personal'
        const spent = { ms: usedTimeOf(change, place) }
        const sharedTime = isPersonal ? conditionTime(OWNER_TIME, spent) : undefined
        const before = last
        last = place
        let isStopped = false
        // The rules of a person share a time and a stop, and their actions go in one order. So the first attempt cuts
        // them only when their runs are large (`RULES_OF_PERSON`), and a cut gives all three to the next job.
        const taken = rules.slice(0, room)
        for (const [index, head] of taken.entries()) {
            const { id: ruleId } = head
            // A read that a slow server ended is no fault of the rule
            const onError = async (error: unknown) => {
                if (isPassing(error)) await note?.({ ruleId, step: 'reads' })
                throw error
            }
            await note?.({ ruleId, step: 'evaluates' })
            const isReadable = await mayRead(db, head, server).catch(onError)
            // The most that its run can take
            const most = isReadable ? (head.size ?? 0) : 0
            if (keptCost > 0 && keptCost + most > PLANS_COST) {
                const previous = taken[index - 1]
                if (previous === undefined) return { runs, handOverAfter: before }
                return { runs, handOverAfter: placeInGroup(place, previous), usedTime: spent.ms }
            }
            const found = isReadable
                ? await evaluateHead(head, subject, db, server, sharedTime, payload.at).catch(
                      onError
                  )
                : null
            const tried = { ruleId, step: found === null ? 'done' : 'writes' } as const
            // One more time: with the step before it, the rule would have the fault of a slow server
            await note?.(tried).catch(() => note(tried))
            if (found === null) continue
            const { rule, run, cost, isStop } = found
            runs.push({ rule, run })
            keptCost += cost
            if (!isStop) continue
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

/** The error stays one of the job when it is of another read, such as one of the package. */
const TOO_LARGE = 'too large to read'
const orTooLarge = (error: unknown): typeof TOO_LARGE => {
    if (isReadTooLarge(error)) return TOO_LARGE
    throw error
}

/** What the rules run for, or null when the change is no event of the trigger. */
async function subjectOf(
    change: EventChange,
    { trigger, payload, attempt }: Dispatch,
    server: EngineServer
): Promise<(Subject & { record: Row }) | typeof TOO_LARGE | null> {
    const { db: ofPackage } = trigger.entry.parts.server
    const ids = { trigger: trigger.ref, record: change.id }
    try {
        const record = await recordAtEvent(trigger.entry, change).catch(orTooLarge)
        if (record === TOO_LARGE) return TOO_LARGE
        if (record === null) {
            // With `after`, the rules up to that place have their runs
            const lost = { ...ids, after: change.after ?? null }
            server.log.warn('automation.dispatch', 'the values of an event are lost', lost)
            return null
        }
        const accepted = await withinTime(PACKAGE_TIME, () => isEvent(trigger, record, ofPackage))
        if (!accepted) return null
        return {
            trigger,
            record,
            isDeleted: change.operation === 'delete',
            changed: change.changed,
            owners: await withinTime(PACKAGE_TIME, () => ownersOf(trigger, record, ofPackage)),
            depth: payload.depth,
            evenIfOff: false,
            isTooLarge: change.cutFields !== undefined,
            cuts: new Map(),
            ofPerson: { folded: new Map() },
        }
    } catch (error) {
        // The attempts after it do not have the error
        if (attempt === LAST_TRY) {
            server.log.error('automation.dispatch', 'nothing says for whom an event is', {
                ...ids,
                ...kindOfError(error),
            })
        }
        throw error
    }
}

/** What a next job gets, and the runs whose actions start now: after the chain that ends with `prior`. */
function nextOf(
    { cut: before, prior, room: _room, tooMany: _tooMany, after: _after, ...event }: EventChange,
    { handOverAfter, usedTime }: Omit<Part, 'runs'>,
    runIds: readonly string[],
    { room = MAX_RUNS, tooMany }: Pick<EventChange, 'room' | 'tooMany'> = {}
) {
    const waiting = [...(before?.runIds ?? []), ...runIds]
    const isCut = usedTime !== undefined
    const rest: EventChange | null = handOverAfter
        ? {
              ...event,
              after: handOverAfter,
              // The size that worked, so that the next job does not fail first
              ...(room < MAX_RUNS && { room, tooMany }),
              ...(isCut && { cut: { runIds: waiting, usedTime } }),
          }
        : null
    return { rest, started: isCut ? [] : waiting, prior }
}

/** Makes the job of the rest and that of the actions. Call it in the transaction of the change. */
async function goOn(
    { rest, started, prior }: ReturnType<typeof nextOf>,
    payload: DispatchPayload,
    server: EngineServer
) {
    await startChain(started, { prior, hasNext: rest !== null }, server)
    if (rest === null) return
    // The actions of the next part come after those of this one
    await enqueueChanges([{ ...rest, prior: started.at(-1) ?? prior }], payload, server.jobs)
}

const enqueueChanges = (
    changes: readonly EventChange[],
    payload: DispatchPayload,
    jobs: EngineServer['jobs']
) => jobs.enqueue(DISPATCH_JOB, { ...payload, changes: rowsText(changes, payload.facts) })

/**
 * The event of a record with more JSON than one read gives, in the form that the hook gives a record with too long texts.
 * The hook has no time to measure the JSON of many records.
 */
async function eventWithStarts(
    { snapshot, after, room, tooMany, cut, prior, ...change }: EventChange,
    { trigger: { ref, entry, trigger } }: Dispatch
): Promise<Pick<DispatchPayload, 'changes' | 'facts'>> {
    const bound = { ref, entry, trigger: trigger as RecordTriggerDef }
    const fields = fieldsOfLarge(bound)
    // The schema of the package has them, and `id` is in each collection, so it stands for all their types
    const read = (keys: string[]): Promise<Row | null> =>
        entry.parts.server.db.get(change.collection as Address, change.id, {
            fields: keys as 'id'[],
        })
    let row = await read(fields.all).catch(orTooLarge)
    // A value that the trigger names is too large itself
    if (row === TOO_LARGE) row = await read(fields.small).catch(orTooLarge)
    // A later write made the texts too long
    if (row === TOO_LARGE) row = null
    const { changes, facts } = largeEvent(bound, change, { ...row, ...snapshot })
    const [event] = eventsOf({ changes, facts })
    if (event === undefined) throw new Error('the event of a large record is lost')
    return { changes: rowsText([{ ...event, after, room, tooMany, cut, prior }], facts), facts }
}

/**
 * Starts the rules for a change. When there are too many for one job, a next job goes on with this change. It does not
 * wait for the actions of this part. It calls `onAnswer` when the functions of the package worked.
 */
async function dispatchChange(
    change: EventChange,
    index: number,
    given: Dispatch,
    db: Db,
    server: EngineServer,
    onAnswer: () => Promise<void> | void
) {
    const { id, collection } = change
    const { trigger, groupsFor, payload, attempt } = given
    const subject = await subjectOf(change, given, server)
    await onAnswer()
    if (subject === TOO_LARGE) {
        const event = await eventWithStarts(change, given)
        const handOver = () => server.jobs.enqueue(DISPATCH_JOB, { ...payload, ...event })
        await db.transaction(handOver, { key: runsKey(index) })
        return
    }
    const remaining = subject && (await groupsFor(change, subject.owners))
    if (attempt > 1) {
        const owners = remaining?.flatMap(({ place }) =>
            place.scope === 'personal' ? [place.owner] : []
        )
        await storeAnswer(db, OWNERS_KEY, owners ?? null)
    }
    const part: Part = remaining
        ? await evaluatePart(remaining, subject, change, given, db, server)
        : { runs: [] }
    const { runs, handOverAfter } = part
    // Also with no rule left, the runs that wait must start
    if (runs.length === 0 && handOverAfter === undefined && change.cut === undefined) return

    const tooMany = await tooManyOf(change, attempt, db)
    // The key is of this job: when it runs again, the transaction does not run a second time. The next job is in it too,
    // so also an attempt that is slower or faster makes no run two times, and leaves no group out.
    const write = async (tx: Tx) => {
        const start = Date.now()
        const runIds: string[] = []
        /** The runs that end here. The others have their notice when their actions end. */
        const notices: Notice[] = []
        for (const { rule, run } of runs) {
            const row = await tx.create('core/rule_runs', {
                rule: rule.id,
                trigger_pkg: packageOfTrigger(trigger.ref),
                fired_at: Date.now(),
                results: [],
                // With the level `none`, the owner must not learn which records of the app change
                collection: run.isShutOut ? null : collection,
                record_id: run.isShutOut ? null : id,
                ...evaluatedValues(run),
            })
            if (run.plan !== null) runIds.push(row.id)
            else {
                const { matched, error } = run
                const ofRun = { runId: row.id, matched, failed: error !== null }
                notices.push({ rule, ...ofRun, limitReached: false })
            }
            await countFailedEvaluation(tx, rule.id, run, server)
        }
        const { snapshot, cutFields } = change
        const record =
            cutFields === undefined
                ? { collection, id, atEvent: snapshot, gone: null }
                : {
                      collection,
                      id,
                      atEvent: null,
                      gone: { record: { ...snapshot, id }, cutFields },
                  }
        const isTooLarge = cutFields !== undefined
        await enqueueNotices(trigger, { ...record, isTooLarge }, notices, server.jobs)
        const ms = Date.now() - start
        const room = nextRoom(roomOf(change, attempt), runs.length, ms, tooMany)
        await goOn(nextOf(change, part, runIds, { room, tooMany }), payload, server)
    }
    await db.transaction(write, { key: runsKey(index) })
}

/** The rule at which the last try ended, when the try says it. */
async function triedRule(db: Db, { kv }: EngineServer) {
    const key = await storedAnswer<string>(db, TRIED_KEY)
    return key && (await kv.get<Tried>(key.answer))
}

/** What a next job of the change gets, and the error of the rule that does not run. */
interface GivenUp {
    next: Omit<Part, 'runs'>
    failed?: Pick<FailedEventPayload, 'ruleId' | 'owner' | 'error'>
    /** The next job goes on from the same place as this one. */
    isAgain?: true
}

/** The rules after that of the last try go on. */
async function giveUpRule(
    groups: readonly RuleGroup[],
    change: EventChange,
    db: Db,
    server: EngineServer
): Promise<GivenUp> {
    const tried = await triedRule(db, server)
    // With no note, the server ended the tries before the first rule. That one gets the error, so the jobs come to an end
    const isTried = ({ id }: RuleHead) => tried === null || id === tried.ruleId
    const found = groups.findIndex(({ rules }) => rules.some(isTried))
    const group = groups[found]
    const rule = group?.rules.find(isTried)
    // It went off or away since then, so it holds back no other rule now
    if (group === undefined || rule === undefined) return { next: {}, isAgain: true }
    const { place, rules } = group
    const isCut = rule !== rules.at(-1)
    const isLast = !isCut && found === groups.length - 1
    const next = {
        ...(!isLast && { handOverAfter: isCut ? placeInGroup(place, rule) : place }),
        ...(isCut && { usedTime: usedTimeOf(change, place) }),
    }
    if (tried?.step === 'done') return { next }
    const owner = place.scope === 'personal' ? place.owner : null
    return { next, failed: { ruleId: rule.id, owner, error: errorOf(rule, tried) } }
}

/**
 * What ended the tries. A rule that is not larger than a save permits is not the cause when the record is large. With a
 * small record, a function of the package can hang for this rule, and only its failures turn the rule off.
 */
function errorOf({ size }: RuleHead, tried: Tried | null): FailedEventPayload['error'] {
    if (tried?.step !== 'evaluates') return 'server'
    const isSaved = size !== null && size <= LARGEST_SIZE
    return isSaved && tried.recordSize > LARGE_RECORD ? 'record' : 'rule'
}

/**
 * The end of the tries for a change whose owners are known. It calls no function of a package and writes no run, because one
 * of these ended each attempt before it. In one transaction, which has no hook, it makes the jobs for the rest, for the
 * runs that wait and for the error.
 */
async function giveUp(
    change: EventChange,
    owners: readonly string[] | null,
    { trigger, groupsFor, payload }: Dispatch,
    db: Db,
    server: EngineServer
) {
    const remaining = owners === null ? [] : await groupsFor(change, new Set(owners))
    const { next, failed, isAgain }: GivenUp =
        remaining.length > 0 ? await giveUpRule(remaining, change, db, server) : { next: {} }
    const { id, collection, operation, changed, cutFields } = change
    if (failed !== undefined) {
        const ofRule: FailedEventPayload = {
            ...failed,
            triggerRef: trigger.ref,
            change: { id, collection, operation, changed, ...(cutFields && { cutFields }) },
            firedAt: Date.now(),
        }
        const write = () => server.jobs.enqueue(FAILED_EVENT_JOB, ofRule)
        await writeError(db, write, () =>
            server.log.error('automation.dispatch', 'the rules of an event could not start', {
                trigger: trigger.ref,
                record: id,
                nextRule: failed.ruleId,
                waitingRules: remaining.reduce((sum, { rules }) => sum + rules.length, 0),
            })
        )
    }
    const write = async () => {
        if (isAgain) {
            await enqueueChanges([change], payload, server.jobs)
            return
        }
        await goOn(nextOf(change, next, []), payload, server)
    }
    await db.transaction(write, { key: GIVE_UP_KEY })
}

/**
 * Makes the job of the error in the history before the writes of the rest, and on its own: so the person hears of it also
 * when these fail each time. `log` runs only for the attempt that made the job.
 */
async function writeError(db: Db, enqueue: () => Promise<unknown>, log: () => void) {
    let isNew = false
    const write = async () => {
        await enqueue()
        isNew = true
    }
    await db.transaction(write, { key: ERROR_KEY })
    if (isNew) log()
}

/**
 * The end of the tries when no try got an answer of the package. The events that it was asked for end, and `others` get one
 * more job.
 */
async function giveUpEvents(
    changes: readonly EventChange[],
    others: readonly EventChange[],
    { trigger, counts, payload }: Dispatch,
    db: Db,
    server: EngineServer
) {
    const { triggerRef, sourceRule, facts, at } = payload
    const broken: BrokenTriggerPayload = {
        triggerRef,
        sourceRule,
        facts,
        at,
        changes: rowsText(changes, facts),
        firedAt: Date.now(),
    }
    const writeBroken = () => server.jobs.enqueue(BROKEN_TRIGGER_JOB, broken)
    await writeError(db, writeBroken, () =>
        server.log.error('automation.dispatch', 'the rules of some events could not start', {
            trigger: trigger.ref,
            records: changes.map(({ id }) => id),
            organizationRules: counts.org,
            personalRules: counts.personal,
        })
    )
    const write = async () => {
        for (const change of changes) {
            await goOn(nextOf(change, {}, []), payload, server)
        }
        const second: DispatchPayload = { ...payload, isSecond: true }
        if (others.length > 0) await enqueueChanges(others, second, server.jobs)
    }
    await db.transaction(write, { key: GIVE_UP_KEY })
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

/**
 * With no rule or no trigger any more, only the runs that wait for the other rules of a person remain. They start under the
 * key of the runs of their change, and not after the end of the tries: so no other attempt starts them again, and none
 * runs rules for the change after their start. A job with such runs has one change.
 */
async function startWaiting(changes: readonly EventChange[], db: Db, server: EngineServer) {
    const waiting = [...changes.entries()].filter(([, { cut }]) => (cut?.runIds.length ?? 0) > 0)
    if (waiting.length === 0 || (await storedAnswer(db, GIVE_UP_KEY)) !== null) return
    for (const [index, { cut, prior }] of waiting) {
        const start = () => startChain(cut?.runIds ?? [], { prior }, server)
        await db.transaction(start, { key: runsKey(index) })
    }
}

/**
 * The first attempt. `last` is the number of changes that remain in this job when a next one has the rest: Ferrobase does
 * not count an attempt that it ended for another job, so a first attempt can run again.
 */
async function dispatchFirst(
    changes: readonly EventChange[],
    last: number | undefined,
    given: Dispatch,
    db: Db,
    server: EngineServer
) {
    const { payload, end } = given
    let failure: { error: unknown } | undefined
    let works = false
    let asked = 0
    for (const [index, change] of changes.slice(0, last).entries()) {
        // Each job starts one change at least, so the jobs come to an end
        if (index > 0 && Date.now() >= end) {
            if (!works || last !== undefined) {
                // A next job would also wait for the package, or there is one, which has only the changes after `last`
                failure ??= { error: new Error('the job has no more time') }
                break
            }
            const handRest = async () => {
                await enqueueChanges(changes.slice(index), payload, server.jobs)
                return index
            }
            await db.transaction(handRest, { key: REST_KEY })
            break
        }
        asked = index + 1
        try {
            await dispatchChange(change, index, given, db, server, () => {
                works = true
            })
        } catch (error) {
            // The other changes have their runs now. The job then runs again for this one.
            failure ??= { error }
        }
    }
    if (failure === undefined) return
    if (changes.length > 1) await storeAnswer(db, works ? WORKS_KEY : ASKED_KEY, asked)
    throw failure.error
}

/**
 * An attempt after a failure. It takes one change. Each other one gets a job of its own when the functions of the package
 * worked for one of them. Until then, each attempt takes one from another part of the list: some bad records at one
 * place do not hold back the good ones.
 */
async function dispatchAgain(
    changes: readonly EventChange[],
    given: Dispatch,
    db: Db,
    server: EngineServer
) {
    const { attempt, payload } = given
    const kept = changes.length > 1 ? await storedAnswer<number>(db, KEPT_KEY) : null
    const open: number[] = []
    for (const index of kept ? [kept.answer] : changes.keys()) {
        if ((await storedAnswer(db, runsKey(index))) === null) open.push(index)
    }
    let isAlone = open.length <= 1
    const keepOnly = async (kept: number) => {
        if (isAlone) return
        const write = async () => {
            for (const index of open) {
                if (index === kept) continue
                await enqueueChanges(changes.slice(index, index + 1), payload, server.jobs)
            }
            return kept
        }
        await db.transaction(write, { key: KEPT_KEY })
        isAlone = true
    }

    let taken = open[0]
    if (taken === undefined) return
    const works = open.length < changes.length || (await storedAnswer(db, WORKS_KEY)) !== null
    if (works) await keepOnly(taken)
    const takenBy = (attempt: number) => open[Math.floor((open.length * (attempt - 1)) / LAST_TRY)]
    if (!isAlone) taken = takenBy(attempt) ?? taken
    const index = taken
    const change = changes[index]
    if (change === undefined) return
    if (attempt < ENDING_ATTEMPT) {
        await dispatchChange(change, index, given, db, server, () => keepOnly(index))
        return
    }
    const owners = isAlone ? await storedAnswer<string[] | null>(db, OWNERS_KEY) : null
    if (owners !== null) return giveUp(change, owners.answer, given, db, server)
    if (isAlone || payload.isSecond) {
        const ended = isAlone ? [change] : changes
        await giveUpEvents(ended, [], given, db, server)
        return
    }
    // With no answer, the package ended the first attempt at its first change
    const ofFirst = (await storedAnswer<number>(db, ASKED_KEY))?.answer ?? 1
    const later = [2, 3, LAST_TRY].map(takenBy)
    const isAsked = (index: number) => index < ofFirst || later.includes(index)
    const ended = changes.filter((_, index) => isAsked(index))
    const others = changes.filter((_, index) => !isAsked(index))
    await giveUpEvents(ended, others, given, db, server)
}

async function dispatchAll(
    changes: readonly EventChange[],
    given: Dispatch,
    db: Db,
    server: EngineServer
) {
    const last = changes.length > 1 ? await storedAnswer<number>(db, REST_KEY) : null
    if (given.attempt === 1) return dispatchFirst(changes, last?.answer, given, db, server)
    await dispatchAgain(changes.slice(0, last?.answer), given, db, server)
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
    const changes = eventsOf(payload)
    if (trigger === undefined) return startWaiting(changes, db, server)
    if (changes.length > MAX_CHANGES) {
        await db.transaction(() => split(payload, changes, server), { key: 'split-the-changes' })
        return
    }
    try {
        // A rule does not start itself
        const counts = await countRules(db, triggerRef, sourceRule)
        if (counts.org + counts.personal === 0) return await startWaiting(changes, db, server)
        const groupsFor = groupsReader(db, payload, counts)
        const given = { trigger, counts, groupsFor, payload, end, attempt }
        await dispatchAll(changes, given, db, server)
    } catch (error) {
        // No attempt comes after this one, so this line is all that says it
        if (attempt >= DISPATCH_ATTEMPTS) {
            server.log.error('automation.dispatch', 'the rules of some events do not run', {
                trigger: triggerRef,
                records: changes.map(({ id }) => id),
                waitingRuns: changes.flatMap(({ cut }) => cut?.runIds ?? []),
                ...kindOfError(error),
            })
        } else if (attempt < ENDING_ATTEMPT) {
            // The end of the memory never comes here, so the next jobs stay smaller then (`tooManyOf`). Without this
            // write they only stay smaller too
            await storeAnswer(db, errorKey(attempt), true).catch(() => {})
        }
        throw error
    }
}
