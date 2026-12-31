// The spend of a month. A request takes its estimated cost before it starts, so two jobs at one time cannot both take the
// last part of the budget. When the server stops during the request, the estimate stays.

import type { Tx } from 'ferrobase:server'

/** The part of a month that one request took. */
export interface Place {
    /** The row of the month, which can be over when the answer comes. */
    usage: string
    estimate: number
}

/** Takes the estimate and counts the call, or gives null when the budget has no room. A null budget has no limit. */
export async function takePlace(
    tx: Tx,
    estimate: number,
    budgetUsd: number | null
): Promise<Place | null> {
    const month = new Date().toISOString().slice(0, 7)
    const [row] = await tx.find('core/classifier_usage', {
        where: { month: { _eq: month } },
        fields: ['cost_usd', 'calls'],
        limit: 1,
    })
    const cost_usd = (row?.cost_usd ?? 0) + estimate
    if (budgetUsd !== null && cost_usd > budgetUsd) return null
    if (row === undefined) {
        const { id } = await tx.create('core/classifier_usage', { month, cost_usd, calls: 1 })
        return { usage: id, estimate }
    }
    const calls = (row.calls ?? 0) + 1
    await tx.update('core/classifier_usage', row.id, { cost_usd, calls })
    return { usage: row.id, estimate }
}

/** Puts the real cost in the place of the estimate. */
export async function correctPlace(tx: Tx, { usage, estimate }: Place, costUsd: number) {
    const row = await tx.get('core/classifier_usage', usage)
    if (row === null) return
    // Not below zero by the rounding of the numbers
    const cost_usd = Math.max(0, (row.cost_usd ?? 0) - estimate + costUsd)
    await tx.update('core/classifier_usage', usage, { cost_usd })
}
