// Ends the runs that no job can end any more, once each day.
//
// The last attempt of a job ends its run with an error. When the server stops in that attempt, or it cannot write, the
// job does not run again. The run, and the runs that wait for it, would show no end for ever.

import type { Db } from 'ferrobase:server'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'

export const LOST_RUNS_JOB = 'automation-lost-runs'
/** The jobs of a run take hours at most while the server runs. After a week off, a server must still do them. */
const LOST_AGE = 7 * 24 * 60 * 60 * 1000
const LOST = 'The server could not finish this run.'
const RULES = 100
/** The most runs that one transaction ends: a transaction can take 1 s. */
const BATCH = 50

export interface LostRunsPayload {
    /** The runs of each rule up to this id are done. */
    afterRule?: string
}

/**
 * It does not count a failure of the rule: a stop of the server is none, and one stop can leave many runs of a rule.
 * `key` is of this read: a job that runs again does not find the same runs.
 */
function endSome(db: Db, ruleIds: string[], key: string) {
    return db.transaction(
        async tx => {
            const now = Date.now()
            const lost = await tx.find('core/rule_runs', {
                // By rule, for the index
                where: {
                    rule: { _in: ruleIds },
                    fired_at: { _lt: now - LOST_AGE },
                    finished_at: { _is_null: true },
                },
                limit: BATCH,
            })
            const set = { error: LOST, run_plan: null, finished_at: now }
            for (const { id } of lost) await tx.update('core/rule_runs', id, set)
            return lost.length
        },
        { key }
    )
}

/** A job with more to do than fits in its time starts the next one, which goes on after `afterRule`. */
export async function endLostRuns(
    { afterRule }: LostRunsPayload,
    db: Db,
    { jobs, log }: Pick<EngineServer, 'jobs' | 'log'>
) {
    const end = Date.now() + JOB_TIME
    let done = afterRule
    const goOn = () =>
        db.transaction(() => jobs.enqueue(LOST_RUNS_JOB, { afterRule: done }), {
            key: 'lost-runs-next-job',
        })

    for (;;) {
        const rules = await db.find('core/rules', {
            ...(done && { where: { id: { _gt: done } } }),
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: RULES,
        })
        if (rules.length === 0) return
        const ids = rules.map(({ id }) => id)
        for (let batch = 0, isFull = true; isFull; batch++) {
            const count = await endSome(db, ids, `lost-runs-after-${done ?? 'none'}-${batch}`)
            if (count > 0) log.warn('automation.lost_runs', 'runs had no end', { runs: count })
            isFull = count === BATCH
            if (isFull && Date.now() >= end) return void (await goOn())
        }
        if (rules.length < RULES) return
        done = ids.at(-1)
        if (Date.now() >= end) return void (await goOn())
    }
}
