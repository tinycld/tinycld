// Reads of notifications that a large row cannot stop.
//
// `get` and `find` give whole rows, and a row that does not fit in the memory of the call ends the call: no code can
// catch that (G121). An aggregate gives only the fields that it names, never a json field, and at most 1 MiB. Over that
// it throws `too_many_groups`, which code can catch.

import type { AggregateDb, Where } from 'ferrobase:server'
import type { Filter as BuiltFilter } from '@ferrobase/client/filter'

type Reads = Pick<AggregateDb, 'aggregate'>

const ADDRESS = 'core/notifications'

/** A filter as JSON. The other form cannot be a part of a larger filter. */
export type NotificationFilter = Exclude<Where<typeof ADDRESS>, BuiltFilter<typeof ADDRESS>>

/** An aggregate gives at most 1000 groups. The rest is room for the rows that come between two reads. */
const MOST_IDS = 500

const ULID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** It is after each character of an id. */
const AFTER_IDS = '~'

export const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

/** The ids of the rows, in their order. It throws for more than 1000. */
export async function idsOf(db: Reads, where: NotificationFilter): Promise<string[]> {
    const groups = await db.aggregate(ADDRESS, {
        where,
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
 * The ids of any number of rows, in parts. An aggregate has no limit and no order, so a part is the ids with the same
 * first characters.
 */
export async function* idParts(
    db: Reads,
    where: NotificationFilter,
    start = ''
): AsyncGenerator<string[]> {
    const part = { _and: [where, { id: { _gte: start, _lt: start + AFTER_IDS } }] }
    const [found] = await db.aggregate(ADDRESS, {
        where: part,
        measures: [
            { fn: 'count', as: 'rows' },
            { fn: 'min', field: 'id', as: 'first' },
            { fn: 'max', field: 'id', as: 'last' },
        ],
    })
    const count = Number(found?.values.rows ?? 0)
    if (count === 0) return
    if (count <= MOST_IDS) {
        yield await idsOf(db, part)
        return
    }
    const shared = sharedStart(String(found.values.first), String(found.values.last))
    for (const character of ULID_CHARACTERS) yield* idParts(db, where, shared + character)
}

export interface PushRow {
    id: string
    type: string
    package: string
    user: string
    title: string
    body: string | null
    path: string | null
    record_collection: string | null
    record_id: string | null
    /** The user read or dismissed it. */
    isSeen: boolean
}

/** What the push needs of a row. Null when it is gone, and `too_large` when its texts have more than 1 MiB. */
export async function readPushRow(db: Reads, id: string): Promise<PushRow | 'too_large' | null> {
    try {
        // With one row, `max` gives the value of the field. An aggregate takes 8 measures and 2 fields of the group
        const [found] = await db.aggregate(ADDRESS, {
            where: { id: { _eq: id } },
            groupBy: ['is_read', 'is_dismissed'],
            measures: [
                { fn: 'max', field: 'type', as: 'type' },
                { fn: 'max', field: 'package', as: 'package' },
                { fn: 'max', field: 'user', as: 'user' },
                { fn: 'max', field: 'title', as: 'title' },
                { fn: 'max', field: 'body', as: 'body' },
                { fn: 'max', field: 'path', as: 'path' },
                { fn: 'max', field: 'record_collection', as: 'collection' },
                { fn: 'max', field: 'record_id', as: 'record' },
            ],
        })
        if (found === undefined) return null
        const { group, values } = found
        const text = (name: string) => {
            const value = values[name] ?? null
            return value === null ? null : String(value)
        }
        return {
            id,
            type: text('type') ?? '',
            package: text('package') ?? '',
            user: text('user') ?? '',
            title: text('title') ?? '',
            body: text('body'),
            path: text('path'),
            record_collection: text('collection'),
            record_id: text('record'),
            isSeen: group.some(Boolean),
        }
    } catch (error) {
        if (codeOf(error) === 'too_many_groups') return 'too_large'
        throw error
    }
}
