// Ends the runs that no job can end any more, once each day.
//
// The last attempt of a job ends its run with an error. When the server stops in that attempt, or it cannot write, the
// job does not run again. The run, and the runs that wait for it, would show no end for ever.

import type { Db } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'

export const LOST_RUNS_JOB = 'automation-lost-runs'
/**
 * The jobs of a run take hours at most while the server runs. A server that was off for some weeks must still do them,
 * and this job starts together with them.
 */
const LOST_AGE = 30 * 24 * 60 * 60 * 1000
const LOST = 'The server could not finish this run.'
const RULES = 100
/** The most runs that one transaction ends: a transaction can take 1 s. */
const BATCH = 50
/** The most runs that one page leaves for the next day. With more, the fault is not that of a run. */
const MAX_LEFT = 20

export interface LostRunsPayload {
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
    onFound: (ids: string[]) => void
) {
    return db.transaction(
        async tx => {
            const now = Date.now()
            const lost = await tx.find('core/rule_runs', {
                // By rule, for the index
                where: {
                    rule: { _in: ruleIds },
                    fired_at: { _lt: now - LOST_AGE },
                    finished_at: { _is_null: true },
                    ...(left.length > 0 && { id: { _nin: left } }),
                },
                limit: size,
            })
            onFound(lost.map(({ id }) => id))
            const set = { error: LOST, run_plan: null, finished_at: now }
            for (const { id } of lost) await tx.update('core/rule_runs', id, set)
            return lost.length
        },
        { key }
    )
}

/**
 * A job with more to do than fits in its time starts the next one, which goes on after `afterRule`.
 *
 * An error does not stop the job: each day it would stop at the same place, and the runs after it would stay open. After
 * an error it takes smaller parts, down to one run, and leaves only the run that has the fault.
 */
export async function endLostRuns(
    { afterRule, left: leftBefore = [], size: sizeBefore = BATCH }: LostRunsPayload,
    db: Db,
    { jobs, log }: Pick<EngineServer, 'jobs' | 'log'>
) {
    const end = Date.now() + JOB_TIME
    let done = afterRule
    let left = [...leftBefore]
    let size = sizeBefore
    const goOn = () => {
        const next: LostRunsPayload = {
            afterRule: done,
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
            const count = await endSome(db, { ruleIds, left, size }, key, ids => {
                found = ids
            })
            if (count > 0) log.warn('automation.lost_runs', 'runs had no end', { runs: count })
            return count === size
        } catch (error) {
            if (size > 1) {
                size = Math.max(1, Math.floor(size / 4))
                return true
            }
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

    for (;;) {
        const rules = await db.find('core/rules', {
            ...(done && { where: { id: { _gt: done } } }),
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: RULES,
        })
        if (rules.length === 0) return
        const ids = rules.map(({ id }) => id)
        for (let part = 0, hasMore = true; hasMore; part++) {
            // With the size: when the job runs again, a stored answer must be of a part as large as this one
            hasMore = await endPart(ids, `lost-runs-after-${done ?? 'none'}-${size}-${part}`)
            if (hasMore && Date.now() >= end) return void (await goOn())
        }
        if (rules.length < RULES) return
        done = ids.at(-1)
        left = []
        if (Date.now() >= end) return void (await goOn())
    }
}
