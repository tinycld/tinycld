import type { Address, AggregateDb, AggregateGroup, Measure, Where } from 'ferrobase:server'

type FieldName<A extends Address> = NonNullable<Measure<A>['field']>

/** The most groups that `db.aggregate` gives. It has no `limit`, and fails above this number. */
const MOST_GROUPS = 1_000
// The form of each id: the server refuses another one
const ID_LENGTH = 26
const ID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** One group for each row that matches: its id, and the value of `field` if there is one. Give no `prefix`. */
async function* groupPartsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>,
    field?: FieldName<NoInfer<A>>,
    prefix = ''
): AsyncGenerator<AggregateGroup['group'][], void, void> {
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
            groupBy: field === undefined ? ['id'] : ['id', field],
            measures: [{ fn: 'count', as: 'count' }],
        })
        yield groups.map(({ group }) => group)
        return
    }
    // Too many: one part for each character after the start that all these ids have
    const first = String(all?.values.first)
    const last = String(all?.values.last)
    let same = 0
    while (first[same] === last[same]) same += 1
    for (const next of ID_CHARACTERS) {
        yield* groupPartsOf(db, collection, where, field, first.slice(0, same) + next)
    }
}

/**
 * The ids of the rows that match, in their order, in parts of 1,000 at most. For work on each row of a person:
 * `db.find` gives the full rows, and a few rows with a large `json` field fill the memory of a hook or a job. Without an
 * index of the fields of `where` and then `id`, each part reads all rows that match.
 */
export async function* idPartsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>
): AsyncGenerator<string[], void, void> {
    for await (const part of groupPartsOf(db, collection, where)) {
        yield part.map(([id]) => String(id))
    }
}

/** As `idPartsOf`, with the value of one date or number of each row. */
export async function* datedPartsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>,
    field: FieldName<NoInfer<A>>
): AsyncGenerator<{ id: string; at: number }[], void, void> {
    for await (const part of groupPartsOf(db, collection, where, field)) {
        yield part.map(([id, at]) => ({ id: String(id), at: Number(at) }))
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

/** The first `size` ids that match. */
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
