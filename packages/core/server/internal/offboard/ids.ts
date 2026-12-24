import type { Address, AggregateDb, Where } from 'ferrobase:server'

/** The most groups that `db.aggregate` gives. It has no `limit`, and fails above this number. */
const MOST_GROUPS = 1_000
// The form of each id: the server refuses another one
const ID_LENGTH = 26
const ID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/**
 * The ids of the rows that match, in their order. For a hook that does work for each row of a person: `db.find` gives the
 * full rows, and a few rows with a large `json` field fill the memory of the hook. The number of the ids has no limit
 * here, so count first. Without an index of the fields of `where` and then `id`, each part reads all rows that match.
 */
export async function idsOf<A extends Address>(
    db: AggregateDb,
    collection: A,
    where: Where<NoInfer<A>>
): Promise<string[]> {
    const ids: string[] = []

    async function addFrom(prefix: string) {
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
            for (const { group } of groups) ids.push(String(group[0]))
            return
        }
        // Too many: one part for each character after the start that all these ids have
        const first = String(all?.values.first)
        const last = String(all?.values.last)
        let same = 0
        while (first[same] === last[same]) same += 1
        for (const next of ID_CHARACTERS) await addFrom(first.slice(0, same) + next)
    }

    await addFrom('')
    return ids
}
