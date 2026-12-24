// The ids of many rows, without the rows. At the pin, `db.find` has no choice of fields, and `db.aggregate` has no pages.
//
// THE INDEX: the collection needs an index with the fields of the filter first, and then `id`. Without one, each part reads
// all the rows again. In SQLite alone, all parts of 100,000 rules took 16.6 s without `enabled` in the filter, which comes
// before `id` in that index, and 0.06 s with it. With an index that ends with a date, use `datedPartsOf`.
//
// THE COST: a daily job that goes over 20,000 rules by these ids takes 0.6 to 0.7 s in all (M4 Pro, a busy machine).

import type { Address, AggregateDb, Measure, Where } from 'ferrobase:server'

/** The most groups that `db.aggregate` gives. It has no `limit`, and fails above this number. */
const MOST_GROUPS = 1_000
// The form of each id: the server refuses another one
const ID_LENGTH = 26
const ID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * The ids of the rows that match, in their order, in parts of 1,000 at most. For work on each row of a person:
 * `db.find` gives the full rows, and a few rows with a large `json` field fill the memory of a hook or a job. Without an
 * index of the fields of `where` and then `id`, each part reads all rows that match. Give no `prefix`: it is for the
 * parts of a part.
 */
export async function* idPartsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>,
    prefix = ''
): AsyncGenerator<string[], void, void> {
    const inPart = {
        _and: [
            where,
            {
                id: {
                    _gte: prefix.padEnd(ID_LENGTH, '0'),
                    _lte: prefix.padEnd(ID_LENGTH, 'Z'),
                },
            },
        ],
    } as Where<NoInfer<A>>
    const [all] = await db.aggregate(collection, {
        where: inPart,
        measures: [
            { fn: 'count', as: 'count' },
            { fn: 'min', field: 'id', as: 'first' },
            { fn: 'max', field: 'id', as: 'last' },
        ],
    })
    const count = Number(all?.values.count ?? 0)
    if (count === 0) return
    if (count <= MOST_GROUPS) {
        const groups = await db.aggregate(collection, {
            where: inPart,
            groupBy: ['id'],
            measures: [{ fn: 'count', as: 'count' }],
        })
        yield groups.map(({ group }) => String(group[0]))
        return
    }
    // Too many: one part for each character after the start that all these ids have
    const first = String(all?.values.first)
    const last = String(all?.values.last)
    let same = 0
    while (first[same] === last[same]) same += 1
    for (const next of ID_CHARACTERS) {
        yield* idPartsOf(db, collection, where, first.slice(0, same) + next)
    }
}

export interface DatedId {
    id: string
    at: number
}

interface DateRange {
    from: number
    to: number
}

/**
 * The ids of the rows that match with their date, in parts of 1,000 at most. Each part is older than the next one, or
 * newer with `isNewestFirst`. Inside a part, the oldest row is first. It is for an index with the fields of `where` and
 * then the date. `field` is a required date. Give no `range`: it is for the parts of a part.
 */
export async function* datedPartsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>,
    field: NonNullable<Measure<NoInfer<A>>['field']>,
    isNewestFirst = false,
    range?: DateRange
): AsyncGenerator<DatedId[], void, void> {
    const within = (dates: object) => ({ _and: [where, { [field]: dates }] }) as Where<NoInfer<A>>
    const inPart = range === undefined ? where : within({ _gte: range.from, _lte: range.to })
    const [all] = await db.aggregate(collection, {
        where: inPart,
        measures: [
            { fn: 'count', as: 'count' },
            { fn: 'min', field, as: 'first' },
            { fn: 'max', field, as: 'last' },
        ],
    })
    const count = Number(all?.values.count ?? 0)
    if (count === 0) return
    if (count <= MOST_GROUPS) {
        const groups = await db.aggregate(collection, {
            where: inPart,
            groupBy: [field, 'id'],
            measures: [{ fn: 'count', as: 'count' }],
        })
        yield groups.map(({ group: [at, id] }) => ({ id: String(id), at: Number(at) }))
        return
    }
    const from = Number(all?.values.first)
    const to = Number(all?.values.last)
    if (from === to) {
        // No order by date can divide these. A caller that needs the newest ones reads all parts of one date
        for await (const ids of idPartsOf(db, collection, within({ _eq: from }))) {
            yield ids.map(id => ({ id, at: from }))
        }
        return
    }
    const middle = Math.floor((from + to) / 2)
    const halves = [
        { from, to: middle },
        { from: middle + 1, to },
    ]
    for (const half of isNewestFirst ? halves.reverse() : halves) {
        yield* datedPartsOf(db, collection, where, field, isNewestFirst, half)
    }
}

/**
 * All ids of a collection after `after`, in pages of `size` at most. For a job that goes over all rows of a collection
 * with a large `json` field: 100 full rules of one person can fill the memory of the job, and then it fails each day.
 *
 * Use it in one loop, not for one page at a time: each start counts all the rows that are left.
 */
export async function* idPagesOf(
    db: AggregateDb,
    collection: Address,
    { after = '0'.repeat(ID_LENGTH), size }: { after?: string; size: number }
): AsyncGenerator<string[], void, void> {
    for await (const part of idPartsOf(db, collection, { id: { _gt: after } })) {
        for (let start = 0; start < part.length; start += size) {
            yield part.slice(start, start + size)
        }
    }
}

/** The first `size` ids of `idPartsOf`. */
export async function firstIdsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>,
    size: number
): Promise<string[]> {
    const ids: string[] = []
    for await (const part of idPartsOf(db, collection, where)) {
        ids.push(...part)
        if (ids.length >= size) break
    }
    return ids.slice(0, size)
}

/** All the ids of `idPartsOf`. Their number has no limit here, so count first. */
export async function idsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>
): Promise<string[]> {
    const ids: string[] = []
    for await (const part of idPartsOf(db, collection, where)) ids.push(...part)
    return ids
}
