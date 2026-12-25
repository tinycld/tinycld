import type { Address, AggregateDb, Where } from 'ferrobase:server'

/**
 * True when a row matches. A count and not `db.find`, which gives the full row: a row with a large `json` field takes
 * much of the time and of the memory of a hook.
 */
export async function hasRows<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>
): Promise<boolean> {
    const [found] = await db.aggregate(collection, {
        where,
        measures: [{ fn: 'count', as: 'count' }],
    })
    return Number(found?.values.count ?? 0) > 0
}
