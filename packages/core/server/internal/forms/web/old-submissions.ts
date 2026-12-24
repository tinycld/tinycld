import type { AggregateDb } from 'ferrobase:server'
import { idPartsOf } from '@tinycld/core/server/internal/ids'

const DAY = 24 * 60 * 60 * 1000
/** The most groups that `db.aggregate` gives. */
const MOST_GROUPS = 1_000

/** A submission is old when it is from before this time. */
export const cutoffOf = (retentionDays: number, now: number) => now - retentionDays * DAY

export interface Old {
    created: number
    id: string
}

/**
 * The submissions of a publication from `from` to before `cutoff`, the oldest first, with no answers. Visitors choose
 * how many submissions there are and how large, so SQLite must read no row and nothing of the young ones: each read here
 * is in the index (publication, created, id).
 *
 * `idPartsOf` alone does not do it. When SQLite has statistics, which Ferrobase makes each day, it uses the index of the
 * ids for a range of ids, and then it reads all rows, also the young ones, to see their time.
 */
export async function* oldRowsOf(
    db: AggregateDb,
    publication: string,
    from: number,
    cutoff: number
): AsyncGenerator<Old, void, void> {
    const where = { publication: { _eq: publication }, created: { _gte: from, _lt: cutoff } }
    const [all] = await db.aggregate('core/form_submissions', {
        where,
        measures: [
            { fn: 'count', as: 'count' },
            { fn: 'min', field: 'created', as: 'first' },
            { fn: 'max', field: 'created', as: 'last' },
        ],
    })
    const count = Number(all?.values.count ?? 0)
    if (count === 0) return
    if (count <= MOST_GROUPS) {
        const groups = await db.aggregate('core/form_submissions', {
            where,
            groupBy: ['created', 'id'],
            measures: [{ fn: 'count', as: 'count' }],
        })
        for (const { group } of groups) yield { created: Number(group[0]), id: String(group[1]) }
        return
    }
    const first = Number(all?.values.first)
    const last = Number(all?.values.last)
    if (first === last) {
        // Too many of one millisecond, which the limit of the submits does not permit: slow is good enough
        for await (const ids of idPartsOf(db, 'core/form_submissions', where))
            for (const id of ids) yield { created: first, id }
        return
    }
    const middle = first + Math.ceil((last - first) / 2)
    yield* oldRowsOf(db, publication, first, middle)
    yield* oldRowsOf(db, publication, middle, last + 1)
}
