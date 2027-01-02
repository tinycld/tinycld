// Ends the runs that no job can end any more, once each day.
//
// The ending attempts of a step job end its run with an error (`runStep`). When all of them are lost, as with a disk
// that stays full, the run and the runs that wait for it would show no end for ever. The chain of a next part of the event (`chain-order.ts`) is not one of these runs: it
// starts when the last run of the lost chain gets its end here.

import type { Db } from 'ferrobase:server'
import {
    notLost,
    startChainAfter,
    sweepChains,
    takeTurnAfter,
} from '@tinycld/core/server/internal/automation/chain-order'
import {
    type DailyWork,
    noteEnd,
    noteStart,
} from '@tinycld/core/server/internal/automation/daily-work'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import { datedPartsOf, idPagesOf } from '@tinycld/core/server/internal/ids'

export const LOST_RUNS_JOB = 'automation-lost-runs'
const WORK: DailyWork = {
    name: 'lost-runs',
    title: 'Some runs of rules show no end',
    body: 'The server ends old runs of rules that have no end, once each day. For three days it could not do all of this work. The log of the server says why.',
}
/**
 * The jobs of a run take hours at most while the server runs. A server that was off for some weeks must still do them,
 * and this job starts together with them.
 */
const LOST_AGE = 30 * 24 * 60 * 60 * 1000
const LOST = 'The server could not finish this run.'
const RULES = 100
/** The most runs that one transaction ends: a transaction can take 1 s of CPU time. */
const BATCH = 50
/** The most runs that one page leaves for the next day. With more, the fault is not that of a run. */
const MAX_LEFT = 20

export interface LostRunsPayload {
    /** Only in the first job of a day. */
    isDaily?: true
    /** An earlier job of the day left a run. */
    hasFailed?: true
    /** The runs of each rule up to this id are done. */
    afterRule?: string
    /** The runs of the next page that no transaction could end. */
    left?: string[]
    /** The most runs of one transaction, after one that failed. */
    size?: number
}

/**
 * It does not count a failure of the rule: a stop of the server is none, and one stop can leave many runs of a rule.
 * `key` is of this read: a job that runs again does not find the same runs. `onFound` hears of the runs before the write.
 */
function endSome(
    db: Db,
    { ruleIds, left, size }: { ruleIds: string[]; left: string[]; size: number },
    key: string,
    onFound: (ids: string[]) => void,
    server: Pick<EngineServer, 'jobs' | 'kv'>
) {
    return db.transaction(
        async tx => {
            const now = Date.now()
            // By rule and date, for the index. With a range of ids, as in `idPartsOf`, a database with statistics reads
            // all the runs, with their large texts. Only the ids: some large plans fill the memory of the job
            const where = {
                rule: { _in: ruleIds },
                fired_at: { _lt: now - LOST_AGE },
                finished_at: { _is_null: true },
                ...(left.length > 0 && { id: { _nin: left } }),
            }
            const found: string[] = []
            // A run that waits for the chain before it is not lost: it did not start
            let isNotLost: Awaited<ReturnType<typeof notLost>> | undefined
            for await (const part of datedPartsOf(tx, 'core/rule_runs', where, 'fired_at')) {
                isNotLost ??= await notLost(server.kv)
                for (const { id } of part) if (!(await isNotLost(id))) found.push(id)
                if (found.length >= size) break
            }
            const lost = found.slice(0, size)
            onFound(lost)
            const set = { error: LOST, run_plan: null, finished_at: now }
            for (const id of lost) {
                await tx.update('core/rule_runs', id, set)
                // No job of this chain is left to start the next one
                await takeTurnAfter(id, server.kv)
                await startChainAfter(id, server, { isLate: true })
            }
            return lost.length
        },
        { key }
    )
}

/**
 * A job with more to do than fits in its time starts the next one, which goes on after `afterRule`.
 *
 * An error does not stop the job: each day it would stop at the same place, and the runs after it would stay open. After
 * an error it takes smaller parts, down to one run, and leaves only the run that has the fault. Each new attempt of the job
 * starts with smaller parts too. `attempt` is 1 for the first time that it runs.
 */
export async function endLostRuns(
    {
        isDaily,
        hasFailed: hadFailed,
        afterRule,
        left: leftBefore = [],
        size: sizeBefore = BATCH,
    }: LostRunsPayload,
    attempt: number,
    db: Db,
    server: Pick<EngineServer, 'jobs' | 'kv' | 'log' | 'notify'>
) {
    const { jobs, log } = server
    const end = Date.now() + JOB_TIME
    if (isDaily) await noteStart(WORK, db, server)
    let hasFailed = hadFailed
    let done = afterRule
    let left = [...leftBefore]
    // A part that fills the memory can end the attempt with no error to catch
    let size = Math.max(1, Math.floor(sizeBefore / 4 ** (attempt - 1)))
    const goOn = () => {
        const next: LostRunsPayload = {
            afterRule: done,
            ...(hasFailed && { hasFailed }),
            ...(left.length > 0 && { left }),
            ...(size < BATCH && { size }),
        }
        return db.transaction(() => jobs.enqueue(LOST_RUNS_JOB, next), {
            key: 'lost-runs-next-job',
        })
    }

    /** Ends a part of the runs of these rules, and says if there can be more of them. */
    async function endPart(ruleIds: string[], key: string) {
        let found: string[] = []
        try {
            const onFound = (ids: string[]) => {
                found = ids
            }
            const count = await endSome(db, { ruleIds, left, size }, key, onFound, server)
            if (count > 0) log.warn('automation.lost_runs', 'runs had no end', { runs: count })
            return count === size
        } catch (error) {
            if (size > 1) {
                size = Math.max(1, Math.floor(size / 4))
                return true
            }
            hasFailed = true
            const [runId] = found
            log.error('automation.lost_runs', 'a run with no end could not be ended', {
                runId: runId ?? null,
                ...kindOfError(error),
            })
            if (runId === undefined) return false
            left.push(runId)
            return left.length < MAX_LEFT
        }
    }

    for await (const ids of idPagesOf(db, 'core/rules', { after: done, size: RULES })) {
        // With the last id: when the job runs again after the delete of a rule, the page has one more rule at its end. The
        // short `lr` leaves room for the number of the part, because a key has at most 64 characters
        const page = `lr-${done ?? 'none'}-${ids.at(-1)}`
        for (let part = 0, hasMore = true; hasMore; part++) {
            // With the size: when the job runs again, a stored answer must be of a part as large as this one
            hasMore = await endPart(ids, `${page}-${size}-${part}`)
            if (hasMore && Date.now() >= end) return void (await goOn())
        }
        done = ids.at(-1)
        left = []
        if (Date.now() >= end) return void (await goOn())
    }
    // After the lost runs have their end: else a chain can start before a run of the chain before it ends
    await sweepChains(db, server, Date.now() - LOST_AGE)
    if (!hasFailed) await noteEnd(WORK, server)
}
