// Reads of notifications that a large row cannot stop: see `bounded-ids.ts`. An aggregate never gives a json field, and
// at most 1 MiB. Over that it throws `too_many_groups`, which code can catch.

import type { AggregateDb, Where } from 'ferrobase:server'
import type { Filter as BuiltFilter } from '@ferrobase/client/filter'
import type { AskIds } from '@tinycld/core/server/internal/notify/bounded-ids'

type Reads = Pick<AggregateDb, 'aggregate'>

const ADDRESS = 'core/notifications'

/** A filter as JSON. The other form cannot be a part of a larger filter. */
export type NotificationFilter = Exclude<Where<typeof ADDRESS>, BuiltFilter<typeof ADDRESS>>

export const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

/** For `idsOf` and `idParts`. */
export const notificationsOf =
    (db: Reads, where: NotificationFilter): AskIds =>
    (ranges, query) =>
        db.aggregate(ADDRESS, { ...query, where: { _and: [where, ...ranges] } })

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
