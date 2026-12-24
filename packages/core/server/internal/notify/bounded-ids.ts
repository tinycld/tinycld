// The ids of the rows of a collection, also when a row is large.
//
// `get` and `find` give whole rows, and a row that does not fit in the memory of the call ends the call: no code can
// catch that (G121). An aggregate gives only the fields that it names.

import type { AggregateGroup } from 'ferrobase:server'

/** The ids from `_gte` to before `_lt`. */
export interface IdRange {
    id: { _gte: string; _lt: string }
}

interface IdQuery {
    groupBy?: readonly 'id'[]
    measures: readonly { fn: 'count' | 'min' | 'max'; field?: 'id'; as: string }[]
}

/** The aggregate of a collection, of the rows of the caller that are in all `ranges` too. */
export type AskIds = (ranges: readonly IdRange[], query: IdQuery) => Promise<AggregateGroup[]>

/** An aggregate gives at most 1000 groups. The rest is room for the rows that come between two reads. */
export const MOST_IDS = 900

const ULID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** It is after each character of an id. */
const AFTER_IDS = '~'

/** From one id to another one, with both. */
export const rangeOf = (first: string, last: string): IdRange => ({
    id: { _gte: first, _lt: last + AFTER_IDS },
})

/** The ids of the rows, in their order. It throws for more than 1000. */
export async function idsOf(ask: AskIds, ranges: readonly IdRange[] = []): Promise<string[]> {
    const groups = await ask(ranges, {
        groupBy: ['id'],
        measures: [{ fn: 'count', as: 'rows' }],
    })
    return groups.map(({ group }) => String(group[0]))
}

function sharedStart(first: string, last: string): string {
    let length = 0
    while (length < first.length && first[length] === last[length]) length += 1
    return first.slice(0, length)
}

/**
 * The ids of any number of rows, in parts of at most `most`. An aggregate has no limit and no order, so a part is the ids
 * with the same first characters.
 *
 * The collection needs an index with the fields that `ask` compares with `_eq`, and then `id`. Without the `id` in it,
 * SQLite can take the index of the ids for the range, and then it reads all rows of the table (`read-cost.test.ts`).
 * The one exception is `activeUsers` (`people.ts`): `users` has no index with the role, and the app cannot add one (G124
 * in `FERROBASE-GAPS.md`). So its search for a role reads all users.
 */
export async function* idParts(ask: AskIds, most = MOST_IDS, start = ''): AsyncGenerator<string[]> {
    const range = rangeOf(start, start)
    const [found] = await ask([range], {
        measures: [
            { fn: 'count', as: 'rows' },
            { fn: 'min', field: 'id', as: 'first' },
            { fn: 'max', field: 'id', as: 'last' },
        ],
    })
    const { rows = 0, first = '', last = '' } = found.values
    if (rows === 0) return
    if (Number(rows) <= most) {
        const ids = await idsOf(ask, [range])
        // The last rows can go away after the count, and the caller makes a range from the first and the last id
        if (ids.length > 0) yield ids
        return
    }
    const shared = sharedStart(String(first), String(last))
    for (const character of ULID_CHARACTERS) yield* idParts(ask, most, shared + character)
}
