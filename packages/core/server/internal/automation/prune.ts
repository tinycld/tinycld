// Deletes old runs and old deliveries, once each day.

import type { Db } from 'ferrobase:server'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'

export const PRUNE_JOB = 'automation-prune'
const KEPT_RUNS = 200
/** The most rows that one transaction deletes: a transaction can take 1 s. */
const BATCH = 100
const DAY = 24 * 60 * 60 * 1000
const DELIVERY_AGE = 7 * DAY
/**
 * A delivery with a body waits for its job, for hours at most while the server runs. A server that was off for a week
 * must still do it. After this time its job is gone, such as when the server stopped in the last run.
 */
const LOST_DELIVERY_AGE = 30 * DAY

export interface PrunePayload {
    /** The runs of each rule up to this id are done. */
    afterRule?: string
}

/**
 * Each transaction here has a key of its own: a job that runs again does not find the same rows, and a key by the order
 * of the writes would then give it the answer of another rule.
 */
function pruneDeliveries(db: Db, batch: number) {
    return db.transaction(
        async tx => {
            const now = Date.now()
            const old = await tx.find('core/webhook_deliveries', {
                where: {
                    received_at: { _lt: now - DELIVERY_AGE },
                    _or: [
                        { body: { _is_null: true } },
                        { received_at: { _lt: now - LOST_DELIVERY_AGE } },
                    ],
                },
                orderBy: [{ field: 'received_at', direction: 'asc' }],
                limit: BATCH,
            })
            if (old.length > 0) {
                await tx.batch(
                    old.map(({ id }) => ({ delete: 'core/webhook_deliveries' as const, id }))
                )
            }
            return old.length
        },
        { key: `prune-deliveries-${batch}` }
    )
}

function pruneRuns(db: Db, ruleId: string, batch: number) {
    return db.transaction(
        async tx => {
            const newest = await tx.find('core/rule_runs', {
                where: { rule: { _eq: ruleId } },
                orderBy: [
                    { field: 'fired_at', direction: 'desc' },
                    { field: 'id', direction: 'desc' },
                ],
                limit: KEPT_RUNS,
            })
            const last = newest[KEPT_RUNS - 1]
            if (!last) return 0
            const old = await tx.find('core/rule_runs', {
                where: {
                    _and: [
                        { rule: { _eq: ruleId } },
                        {
                            _or: [
                                { fired_at: { _lt: last.fired_at } },
                                {
                                    _and: [
                                        { fired_at: { _eq: last.fired_at } },
                                        { id: { _lt: last.id } },
                                    ],
                                },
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
                },
                // The order of the index. By the default order, by id, each batch would read and sort all old runs
                orderBy: [{ field: 'fired_at', direction: 'asc' }],
                limit: BATCH,
            })
            if (old.length > 0) {
                await tx.batch(old.map(({ id }) => ({ delete: 'core/rule_runs' as const, id })))
            }
            return old.length
        },
        { key: `prune-runs-${ruleId}-${batch}` }
    )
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

/** True when the time of the job ended before the last old delivery. */
async function pruneAllDeliveries(db: Db, isLate: () => boolean) {
    for (let batch = 0; (await pruneDeliveries(db, batch)) === BATCH; batch++) {
        if (isLate()) return true
    }
    return false
}

/** True when the time of the job ended before the last old run of the rule. */
async function pruneAllRuns(db: Db, ruleId: string, isLate: () => boolean) {
    for (let batch = 0; (await pruneRuns(db, ruleId, batch)) === BATCH; batch++) {
        if (isLate()) return true
    }
    return false
}

/**
 * A job with more to do than fits in its time starts the next one, which goes on after `afterRule`. An error does not
 * stop the job: each day it would stop at the same place, and the rows after it would stay.
 */
export async function prune(
    { afterRule }: PrunePayload,
    db: Db,
    { jobs, log }: { jobs: Pick<EngineServer['jobs'], 'enqueue'>; log: EngineServer['log'] }
) {
    const end = Date.now() + JOB_TIME
    const isLate = () => Date.now() >= end
    let done = afterRule
    const goOn = () =>
        db.transaction(() => jobs.enqueue(PRUNE_JOB, { afterRule: done }), {
            key: `prune-next-after-${done ?? 'none'}`,
        })

    let hasMoreDeliveries = false
    try {
        hasMoreDeliveries = await pruneAllDeliveries(db, isLate)
    } catch (error) {
        log.error('automation.prune', 'old deliveries could not be deleted', {
            error: String(error),
        })
    }
    if (hasMoreDeliveries) return void (await goOn())
    // In pages of rules: one aggregate gives at most 1,000 groups
    for (;;) {
        const rules = await db.find('core/rules', {
            ...(done && { where: { id: { _gt: done } } }),
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: BATCH,
        })
        if (rules.length === 0) return
        const long = await longRules(
            db,
            rules.map(({ id }) => id)
        )
        for (const { id } of rules) {
            if (long.has(id)) {
                let hasMoreRuns = false
                try {
                    hasMoreRuns = await pruneAllRuns(db, id, isLate)
                } catch (error) {
                    log.error('automation.prune', 'old runs of a rule could not be deleted', {
                        ruleId: id,
                        error: String(error),
                    })
                }
                // Not in the `try`: when there is no new job, this one must fail and run again
                if (hasMoreRuns) return void (await goOn())
            }
            done = id
            // After each rule: a rule with less than a full batch takes a transaction too
            if (isLate()) return void (await goOn())
        }
        if (rules.length < BATCH) return
    }
}
