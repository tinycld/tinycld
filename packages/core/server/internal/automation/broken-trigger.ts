// The jobs for events of which the functions of a package could not say if they are for a rule, or for whom. No rule has
// the fault. A broken package fails for each event, so the history gets few rows of it, and the administrators hear of
// it.
//
// One job at a time writes the rows. When it has no more time, a next one goes on after its place, so the rules of other
// triggers do not wait for all of it.

import type { Db } from 'ferrobase:server'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    accessOf,
    ownersOf,
    recordAtEvent,
    type Subject,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import {
    ownersOfPart,
    type StoredOwners,
    storeOwners,
} from '@tinycld/core/server/internal/automation/event-owners'
import {
    createFailedRun,
    failedSubject,
} from '@tinycld/core/server/internal/automation/failed-event'
import { storedAnswer } from '@tinycld/core/server/internal/automation/job-answers'
import { PACKAGE_TIME } from '@tinycld/core/server/internal/automation/limits'
import {
    type DispatchPayload,
    type EngineServer,
    type EventChange,
    eventsOf,
} from '@tinycld/core/server/internal/automation/on-changes'
import {
    type GroupsReader,
    groupsReader,
    type Place,
    placeInGroup,
    type RuleGroup,
} from '@tinycld/core/server/internal/automation/rule-groups'
import {
    countRules,
    type RuleCounts,
    type RuleHead,
} from '@tinycld/core/server/internal/automation/rule-reads'
import { JOB_TIME, MAX_RUNS } from '@tinycld/core/server/internal/automation/runs'
import { withinTime } from '@tinycld/core/server/internal/time-limit'

export const BROKEN_TRIGGER_JOB = 'automation-broken-trigger'
export const BROKEN_TRIGGER_ATTEMPTS = 5
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const NOT_KNOWN = 'The server could not find out if this event is for this rule.'
const NEXT_KEY = 'broken-trigger-next'

/** Where a job is. The rules of the organization come first, and then for each change those of its owners. */
interface BrokenPlace {
    isOrgDone: boolean
    /** The index of the change. */
    change: number
    /** There as soon as the package gave them. `part` is the one at work. */
    owners?: StoredOwners & { part: number }
    /** The last rule that is done, in the organization or in the part of the owners. */
    after?: Place
    /** The personal rules that have their row, from the start of this change on. */
    done: number
}

export interface BrokenTriggerPayload
    extends Pick<DispatchPayload, 'triggerRef' | 'changes' | 'facts' | 'sourceRule' | 'at'> {
    firedAt: number
    /** Not in the first job. */
    place?: BrokenPlace
    /** The most rows of one transaction, when a larger one failed in an earlier job. */
    room?: number
}

/** At most one time each day for a trigger. */
async function tellAdministrators(
    { ref, entry, trigger }: Subject['trigger'],
    db: Db,
    server: EngineServer
) {
    const tell = async () => {
        const mark = `automation.broken-trigger:${ref}`
        if (!(await server.kv.set(mark, true, { ifAbsent: true, ttl: DAY }))) return
        await server.notify.notifyAdministrators({
            type: 'automation_disabled',
            title: 'Some rules do not run',
            body: `The app “${entry.pkg}” has a problem with the trigger “${trigger.label}”. The rules with this trigger did not run for some events.`,
        })
    }
    await db.transaction(tell, { key: 'tell-the-administrators' })
}

const nobody: ReadonlySet<string> = new Set<string>()
/** Before the first person, so the reader does not read the rules of the organization again. */
const BEFORE_PEOPLE: Place = { scope: 'personal', owner: '' }

interface Walk {
    trigger: Subject['trigger']
    changes: readonly EventChange[]
    counts: RuleCounts
    groupsFor: GroupsReader
    firedAt: number
    isLast: boolean
    db: Db
    server: EngineServer
}

/** What one attempt did. */
interface Progress {
    place: BrokenPlace
    /** Whether a rule has its row, or needs none. */
    isUseful: boolean
    /** The rules whose row could not be written. */
    failed: string[]
    failure?: { error: unknown }
    /** The most rows of one transaction. */
    room: number
    /** This attempt made `room` smaller than it was. */
    isSmaller: boolean
}

const markOf = ({ id }: RuleHead) => `automation.broken-trigger-row:${id}`

/** A key has at most 64 characters, so it cannot name each rule. */
function writeKeyOf(rules: readonly RuleHead[]) {
    const [first] = rules
    const count = rules.length === 1 ? '' : `${rules.length}-`
    return `broken-trigger-of-${count}${first?.id}`
}

/**
 * Writes the rows of some rules of one group in one transaction: the rules of one person, or one rule of the
 * organization. So one read of the access answers for all of them. Gives how many of them have their row, which is less
 * than all when their owner may not hear of the event.
 */
async function writeRowsOfPart(
    rules: readonly RuleHead[],
    change: EventChange,
    owners: ReadonlySet<string>,
    { trigger, firedAt, db, server: { kv } }: Walk
): Promise<number> {
    const open: RuleHead[] = []
    for (const rule of rules) {
        if ((await kv.get(markOf(rule))) === null) open.push(rule)
    }
    const [first] = open
    if (first === undefined) return rules.length
    // Also a run with an error tells the owner about the record
    const subject = failedSubject(trigger, change, owners)
    if ((await accessOf(first, subject, db)) === null) return rules.length - open.length
    await db.transaction(
        async tx => {
            for (const rule of open) {
                // With the row in one transaction, so a rule has one row, also when two jobs come to it
                const mark = markOf(rule)
                if (!(await kv.set(mark, true, { ifAbsent: true, ttl: HOUR }))) continue
                const of = { ruleId: rule.id, triggerRef: trigger.ref }
                await createFailedRun(tx, of, change, firedAt, NOT_KNOWN)
            }
        },
        { key: writeKeyOf(open) }
    )
    return rules.length
}

/** Moves the place of `progress` after a part, of which `written` rules have their row. */
function goPast(progress: Progress, ofGroup: Place, rules: readonly RuleHead[], written: number) {
    const last = rules.at(-1)
    if (last === undefined) return
    const { place } = progress
    const counted = ofGroup.scope === 'personal' ? written : 0
    progress.place = { ...place, after: placeInGroup(ofGroup, last), done: place.done + counted }
}

/** Goes over the rules, and gives false when no time is left. */
async function writeRows(
    groups: readonly RuleGroup[],
    change: EventChange,
    owners: ReadonlySet<string>,
    walk: Walk,
    progress: Progress,
    isLate: () => boolean
): Promise<boolean> {
    for (const { place: ofGroup, rules } of groups) {
        let start = 0
        while (start < rules.length) {
            // Not before the first one, so each job does a part. A smaller size for the next job is a part too
            const isStarted = progress.isUseful || progress.failed.length > 0
            if ((isStarted || progress.isSmaller) && isLate()) return false
            const part = rules.slice(start, start + progress.room)
            try {
                const written = await writeRowsOfPart(part, change, owners, walk)
                progress.isUseful = true
                goPast(progress, ofGroup, part, written)
            } catch (error) {
                // Smaller: one rule that cannot be written, or too many for the time, holds back no other one
                if (part.length > 1) {
                    progress.room = Math.floor(part.length / 2)
                    progress.isSmaller = true
                    // The rows can all get there in smaller parts, so only this line says that a size does not work
                    walk.server.log.warn(
                        'automation.dispatch',
                        'the errors of a part go in smaller parts',
                        {
                            trigger: walk.trigger.ref,
                            rules: part.length,
                            ...kindOfError(error),
                        }
                    )
                    continue
                }
                progress.failure ??= { error }
                progress.failed.push(...part.map(({ id }) => id))
                goPast(progress, ofGroup, part, 0)
                // One rule alone failed, so the rule was the cause, and not the size
                progress.room = MAX_RUNS
                progress.isSmaller = false
            }
            start += part.length
        }
    }
    return true
}

/** The people of the event who have a rule. Null when the package does not say who they are: the log then has it. */
async function peopleOf(
    change: EventChange,
    { trigger, counts, changes, groupsFor, isLast, db, server }: Walk,
    { place }: Progress
): Promise<StoredOwners | null> {
    const record = await recordAtEvent(trigger.entry, change)
    let unknown: unknown = new Error('the function did not end')
    const ask = async () => {
        if (record === null) return []
        const { db: ofPackage } = trigger.entry.parts.server
        const owners = await withinTime(PACKAGE_TIME, () =>
            ownersOf(trigger, record, ofPackage)
        ).catch(error => {
            unknown = error
            return null
        })
        if (owners === null) return null
        const groups = await groupsFor({ after: BEFORE_PEOPLE }, owners)
        return groups.flatMap(({ place }) => (place.scope === 'personal' ? [place.owner] : []))
    }
    const stored = await storeOwners(`change-${place.change}`, ask, isLast, db, server)
    if (stored !== null) return stored
    // Nobody knows who may hear of the event. The other events do not ask: the function can fail for each one
    server.log.error('automation.dispatch', 'the errors of some personal rules are missing', {
        trigger: trigger.ref,
        records: changes.map(({ id }) => id),
        personalRules: counts.personal - place.done,
        ...kindOfError(unknown),
    })
    return null
}

/** Goes on from the place of `progress`. It gives false when a next job must go on. */
async function goOver(walk: Walk, progress: Progress, isLate: () => boolean): Promise<boolean> {
    const { changes, counts, groupsFor, server } = walk
    const write = (
        groups: readonly RuleGroup[],
        change: EventChange,
        owners: ReadonlySet<string>
    ) => writeRows(groups, change, owners, walk, progress, isLate)
    const [first] = changes
    if (first === undefined) return true
    // They need no function of the package, which can end the job. Each event is an event for all of them
    if (!progress.place.isOrgDone) {
        const ofOrg = await groupsFor(progress.place, nobody)
        if (!(await write(ofOrg, first, nobody))) return false
        progress.place = { isOrgDone: true, change: 0, done: 0 }
    }
    for (const [index, change] of changes.entries()) {
        if (index < progress.place.change) continue
        if (index > progress.place.change) {
            progress.place = { isOrgDone: true, change: index, done: 0 }
        }
        if (counts.personal === 0) return true
        if (progress.place.owners === undefined) {
            if (progress.isUseful && isLate()) return false
            const stored = await peopleOf(change, walk, progress)
            if (stored === null) return true
            progress.place = { ...progress.place, owners: { ...stored, part: 0 } }
        }
        for (;;) {
            const { owners, after = BEFORE_PEOPLE } = progress.place
            if (owners === undefined || owners.part >= owners.parts) break
            const people = await ownersOfPart(owners, owners.part, server)
            const personal = await groupsFor({ after }, people)
            if (!(await write(personal, change, people))) return false
            const { after: _done, ...place } = progress.place
            progress.place = { ...place, owners: { ...owners, part: owners.part + 1 } }
        }
        if (progress.place.done >= counts.personal) return true
    }
    return true
}

/** It is safe to run again. `attempt` is 1 for the first time that it runs. */
export async function writeBrokenTrigger(
    payload: BrokenTriggerPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const end = Date.now() + JOB_TIME
    const isLast = attempt >= BROKEN_TRIGGER_ATTEMPTS
    const { log } = server
    const { triggerRef } = payload
    const changes = eventsOf(payload)
    const ids = { trigger: triggerRef, records: changes.map(({ id }) => id) }
    const trigger = findTrigger(triggerRef)
    if (trigger === undefined) {
        log.warn('automation.dispatch', 'the trigger of a failed event is gone', ids)
        return
    }
    let untold: { error: unknown } | undefined
    if (payload.place === undefined) {
        try {
            await tellAdministrators(trigger, db, server)
        } catch (error) {
            untold = { error }
            if (isLast) {
                log.error(
                    'automation.dispatch',
                    'the administrators were not told of a broken trigger',
                    { ...ids, ...kindOfError(error) }
                )
            }
        }
    }
    // Not when an earlier attempt made the next job, and then failed or was stopped
    const isDone = attempt > 1 && (await storedAnswer(db, NEXT_KEY)) !== null
    if (!isDone) await writePart(payload, trigger, changes, isLast, end, db, server)
    // For another attempt. The rows do not wait for it
    if (untold !== undefined) throw untold.error
}

/** Writes rows while there is time, and starts the next job. */
async function writePart(
    payload: BrokenTriggerPayload,
    trigger: Subject['trigger'],
    changes: readonly EventChange[],
    isLast: boolean,
    end: number,
    db: Db,
    server: EngineServer
) {
    const { log, jobs } = server
    const { triggerRef, firedAt } = payload
    const start = payload.place ?? { isOrgDone: false, change: 0, done: 0 }
    const progress: Progress = {
        place: start,
        isUseful: false,
        failed: [],
        room: payload.room ?? MAX_RUNS,
        isSmaller: false,
    }
    let isEnd = false
    try {
        // No full rule: the row in the history needs none, and a large one would end this job for all the others
        const counts = await countRules(db, triggerRef, payload.sourceRule)
        const groupsFor = groupsReader(db, payload, counts)
        const walk = { trigger, changes, counts, groupsFor, firedAt, isLast, db, server }
        isEnd = await goOver(walk, progress, () => Date.now() >= end)
    } catch (error) {
        progress.failure ??= { error }
    }
    const ids = { trigger: triggerRef, records: changes.map(({ id }) => id) }
    // The next attempt goes from the same place, and what has a row takes little time
    const { failure, failed, place, isUseful } = progress
    if (failure !== undefined && !isLast) throw failure.error

    // With no row, only a smaller size is progress: it cannot get smaller without end. A rule that failed alone says that
    // the size was not the cause, and a next job would fail too
    const isStopped = !isEnd && !isUseful && (failed.length > 0 || !progress.isSmaller)
    if (failure !== undefined) {
        // No attempt comes after this one, so this line is all that says it
        log.error('automation.dispatch', 'the error of some rules is not in their history', {
            ...ids,
            ruleIds: failed,
            // No next job: it would fail too, and the jobs would not come to an end
            ...(isStopped && { isStopped, place }),
            ...kindOfError(failure.error),
        })
    }
    if (!isEnd && !isStopped) {
        const { room: _before, ...same } = payload
        const { room } = progress
        const next: BrokenTriggerPayload = { ...same, place, ...(room < MAX_RUNS && { room }) }
        await db.transaction(async () => void (await jobs.enqueue(BROKEN_TRIGGER_JOB, next)), {
            key: NEXT_KEY,
        })
    }
    if (failure !== undefined) throw failure.error
}
