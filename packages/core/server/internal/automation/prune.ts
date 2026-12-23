// Deletes old runs and old deliveries, once each day.

import type { Db } from 'ferrobase:server'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'

export const PRUNE_JOB = 'automation-prune'
const KEPT_RUNS = 200
/** The most rows that one transaction deletes: a transaction can take 1 s. */
const BATCH = 100
const DAY = 24 * 60 * 60 * 1000
const DELIVERY_AGE = 7 * DAY
// A job ends at 10 s
const JOB_TIME = 5_000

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
            const old = await tx.find('core/webhook_deliveries', {
                where: { received_at: { _lt: Date.now() - DELIVERY_AGE } },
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

/** A job with more to do than fits in its time starts the next one, which goes on after `afterRule`. */
export async function prune(
    { afterRule }: PrunePayload,
    db: Db,
    { jobs }: { jobs: Pick<EngineServer['jobs'], 'enqueue'> }
) {
    const end = Date.now() + JOB_TIME
    const isLate = () => Date.now() >= end
    let done = afterRule
    const goOn = () =>
        db.transaction(() => jobs.enqueue(PRUNE_JOB, { afterRule: done }), {
            key: `prune-next-after-${done ?? 'none'}`,
        })

    for (let batch = 0; (await pruneDeliveries(db, batch)) === BATCH; batch++) {
        if (isLate()) return void (await goOn())
    }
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
                for (let batch = 0; (await pruneRuns(db, id, batch)) === BATCH; batch++) {
                    if (isLate()) return void (await goOn())
                }
            }
            done = id
        }
        if (rules.length < BATCH) return
        if (isLate()) return void (await goOn())
    }
}
