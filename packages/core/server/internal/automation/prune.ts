// Deletes old runs and old deliveries, once each day.

import type { Db } from 'ferrobase:server'
import {
    type DailyWork,
    noteEnd,
    noteStart,
} from '@tinycld/core/server/internal/automation/daily-work'
import { isPassing } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import { type DatedId, datedPartsOf, idPagesOf } from '@tinycld/core/server/internal/ids'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'

export const PRUNE_JOB = 'automation-prune'
const WORK: DailyWork = {
    name: 'prune',
    title: 'Old runs of rules are not deleted',
    body: 'The server deletes old runs of rules and old webhook deliveries, once each day. For three days it could not do all of this work. The log of the server says why.',
}
const KEPT_RUNS = 200
/** The most rows that one transaction deletes: a transaction can take 1 s. */
const BATCH = 100
/** For rows with a body of 1 MiB at most: the server holds each deleted row in its memory until the commit (G118). */
const BODY_BATCH = 10
/**
 * The server holds the `json` of each deleted run as parsed values, and small objects then cost far more than a text
 * (G134). Runs with 1 MiB of them, on a busy M4 Pro: 3 took 0.2 to 0.4 s and 260 MiB of the server, 5 took 0.3 to 1.3 s.
 */
const RUN_BATCH = 3
const DAY = 24 * 60 * 60 * 1000
const DELIVERY_AGE = 7 * DAY
/**
 * A delivery with a body waits for its job, for hours at most while the server runs. A server that was off for a week
 * must still do it. After this time its job is gone, such as when the server stopped in the last run.
 */
const LOST_DELIVERY_AGE = 30 * DAY

/**
 * For a write that did not happen because of a limit of time. A busy server is often busy for more than one try, so the
 * next rounds have a growing wait and smaller parts. After them, the job of the next day is the last net.
 */
export const ROUND_WAITS = [1, 5, 15, 60].map(minutes => minutes * 60 * 1000)

export interface PrunePayload {
    /** Only in the first job of a day. */
    isDaily?: true
    /** An earlier job of this round left rows. */
    hasFailed?: true
    /** The runs of each rule up to this id are done. */
    afterRule?: string
    /** 0 or none for the job of each day. A round goes over all the rows, and can take more than one job. */
    round?: number
    /** In an earlier job of this round, a delete passed a limit of time. */
    hasLeft?: boolean
}

const partOf = (round: number, most: number) => Math.max(1, Math.floor(most / 4 ** round))

const DELIVERIES = 'core/webhook_deliveries'
type Pruned = typeof DELIVERIES | 'core/rule_runs'

interface Watch {
    isLate: () => boolean
    onError: (error: unknown) => void
}

/**
 * Deletes the rows of the parts, which have only the ids: some large runs or bodies fill the memory of the job. True when
 * the time of the job ended before the last one, and a next job must go on.
 *
 * An error does not stop it: the same rows are the first ones each day, and those after them would stay for ever. When
 * errors took all the time, no next job goes on, because it would do the same.
 */
async function deleteAll(
    db: Db,
    collection: Pruned,
    parts: AsyncIterable<DatedId[]>,
    size: number,
    { isLate, onError }: Watch
): Promise<boolean> {
    let hasDeleted = false
    let hasFailed = false
    for await (const part of parts) {
        for (let start = 0; start < part.length; start += size) {
            if ((hasDeleted || hasFailed) && isLate()) return hasDeleted
            const ids = part.slice(start, start + size).map(({ id }) => id)
            try {
                await deleteSome(db, collection, ids)
                hasDeleted = true
            } catch (error) {
                rethrowIfMemoryEnded(error)
                onError(error)
                hasFailed = true
            }
        }
    }
    return false
}

function deleteSome(db: Db, collection: Pruned, ids: string[]) {
    return db.transaction(
        async tx => {
            // A delete of a rule since the read took its runs too, and a delete of a row that is gone is an error
            const there = await tx.aggregate(collection, {
                where: { id: { _in: ids } },
                groupBy: ['id'],
                measures: [{ fn: 'count', as: 'rows' }],
            })
            if (there.length === 0) return
            await tx.batch(there.map(({ group }) => ({ delete: collection, id: String(group[0]) })))
        },
        // By the first row: a job that runs again does not find the same rows, and it finds no row that is deleted
        { key: `prune-from-${ids[0]}` }
    )
}

const newestFirst = (a: DatedId, b: DatedId) => b.at - a.at || (a.id < b.id ? 1 : -1)

/** The oldest run of the rule that stays, or undefined when there are not so many. */
async function lastKeptRun(db: Db, ruleId: string): Promise<DatedId | undefined> {
    let newest: DatedId[] = []
    const ofRule = { rule: { _eq: ruleId } }
    for await (const part of datedPartsOf(db, 'core/rule_runs', ofRule, 'fired_at', true)) {
        const last = newest[KEPT_RUNS - 1]
        // More than one part can have the date of the last one, and only the ids then say which run is newer
        if (last !== undefined && (part.at(-1)?.at ?? 0) < last.at) break
        newest = [...newest, ...part].sort(newestFirst).slice(0, KEPT_RUNS)
    }
    return newest[KEPT_RUNS - 1]
}

/** The rules of `ids` that have more runs than stay. */
async function longRules(db: Db, ids: string[]) {
    const counts = await db.aggregate('core/rule_runs', {
        where: { rule: { _in: ids } },
        groupBy: ['rule'],
        measures: [{ fn: 'count', as: 'runs' }],
    })
    const long = counts.filter(({ values }) => Number(values.runs) > KEPT_RUNS)
    return new Set(long.map(({ group }) => String(group[0])))
}

/** The old deliveries in two parts, so that an error of one does not stop the other. */
function oldDeliveries(round: number) {
    const now = Date.now()
    // `_gt` changes no result. With `_lt` alone, SQLite with no statistics reads all deliveries in the order of their ids
    const before = (age: number) => ({ received_at: { _gt: 0, _lt: now - age } })
    const ended = { ...before(DELIVERY_AGE), body: { _is_null: true } }
    const lost = { ...before(LOST_DELIVERY_AGE), body: { _is_null: false } }
    return [
        { where: ended, size: partOf(round, BATCH) },
        { where: lost, size: partOf(round, BODY_BATCH) },
    ]
}

/** True when the time of the job ended before the last old run of the rule. */
async function pruneRuns(db: Db, ruleId: string, size: number, watch: Watch) {
    const last = await lastKeptRun(db, ruleId)
    if (last === undefined) return false
    const where = {
        _and: [
            { rule: { _eq: ruleId } },
            {
                _or: [
                    { fired_at: { _lt: last.at } },
                    { _and: [{ fired_at: { _eq: last.at } }, { id: { _lt: last.id } }] },
                ],
            },
            // A young run with no end can still be at work
            {
                _or: [
                    { finished_at: { _is_null: false } },
                    { fired_at: { _lte: Date.now() - DAY } },
                ],
            },
        ],
    }
    const parts = datedPartsOf(db, 'core/rule_runs', where, 'fired_at')
    return deleteAll(db, 'core/rule_runs', parts, size, watch)
}

/**
 * A job with more to do than fits in its time starts the next one, which goes on after `afterRule`. An error does not
 * stop the job: each day it would stop at the same place, and the rows after it would stay. After a limit of time, a next
 * round tries again.
 */
export async function prune(
    { isDaily, hasFailed: hadFailed, afterRule, round = 0, hasLeft: hadLeft = false }: PrunePayload,
    db: Db,
    server: Pick<EngineServer, 'jobs' | 'kv' | 'log' | 'notify'>
) {
    const { jobs, log } = server
    const end = Date.now() + JOB_TIME
    const isLate = () => Date.now() >= end
    const runSize = partOf(round, RUN_BATCH)
    let done = afterRule
    let hasLeft = hadLeft
    let hasFailed = hadFailed
    /** What notes the errors of one part of the work. Only the first one is in the log: a full disk gives many. */
    const watchOf = (text: string, ids: object = {}): Watch => {
        let isLogged = false
        const onError = (error: unknown) => {
            if (isPassing(error)) hasLeft = true
            else hasFailed = true
            if (!isLogged) log.error('automation.prune', text, { ...ids, error: String(error) })
            isLogged = true
        }
        return { isLate, onError }
    }
    if (isDaily) await noteStart(WORK, db, server)
    const goOn = () => {
        const next = {
            ...(done && { afterRule: done }),
            ...(hasFailed && { hasFailed }),
            ...(round > 0 && { round }),
            ...(hasLeft && { hasLeft }),
        }
        return db.transaction(() => jobs.enqueue(PRUNE_JOB, next), {
            key: `prune-next-after-${done ?? 'none'}`,
        })
    }

    for (const old of oldDeliveries(round)) {
        let hasMore = false
        const watch = watchOf('old deliveries could not be deleted')
        try {
            const parts = datedPartsOf(db, DELIVERIES, old.where, 'received_at')
            hasMore = await deleteAll(db, DELIVERIES, parts, old.size, watch)
        } catch (error) {
            rethrowIfMemoryEnded(error)
            watch.onError(error)
        }
        if (hasMore) return void (await goOn())
    }
    // In pages of rules: `_in` takes at most 100 values
    for await (const ids of idPagesOf(db, 'core/rules', { after: done, size: BATCH })) {
        let long: Set<string>
        try {
            long = await longRules(db, ids)
        } catch (error) {
            rethrowIfMemoryEnded(error)
            const place = { afterRule: done ?? null }
            watchOf('the runs of some rules could not be counted', place).onError(error)
            done = ids.at(-1)
            if (isLate()) return void (await goOn())
            continue
        }
        for (const id of ids) {
            if (long.has(id)) {
                let hasMoreRuns = false
                const watch = watchOf('old runs of a rule could not be deleted', { ruleId: id })
                try {
                    hasMoreRuns = await pruneRuns(db, id, runSize, watch)
                } catch (error) {
                    rethrowIfMemoryEnded(error)
                    watch.onError(error)
                }
                // Not in the `try`: when there is no new job, this one must fail and run again
                if (hasMoreRuns) return void (await goOn())
            }
            done = id
            // After each rule: a rule with less than a full batch takes a transaction too
            if (isLate()) return void (await goOn())
        }
    }
    if (!hasLeft && !hasFailed) return void (await noteEnd(WORK, server))
    const delay = ROUND_WAITS[round]
    if (!hasLeft || delay === undefined) return
    await db.transaction(() => jobs.enqueue(PRUNE_JOB, { round: round + 1 }, { delay }), {
        key: 'prune-in-a-next-round',
    })
}
