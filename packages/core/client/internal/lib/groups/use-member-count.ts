import { ferrobaseAggregate } from '@ferrobase/client'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { createCollection, useLiveQuery } from '@tanstack/react-db'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { useState, useSyncExternalStore } from 'react'

/** The server counts, so no membership comes to the client. A group with no member has no row. */
function countMembers({ connection, closed }: Db) {
    const counts = createCollection(
        ferrobaseAggregate({
            connection,
            collection: ferrobaseSchema.group_members,
            groupBy: ['group_id'],
            measures: [{ fn: 'count', as: 'members' }],
        })
    )
    closed.addEventListener('abort', () => void counts.cleanup({ dependents: true }))
    return counts
}

type MemberCounts = ReturnType<typeof countMembers>

// One for all groups: a connection has at most 16 aggregates
const countsOf = new WeakMap<Db, MemberCounts>()

function sharedCounts(db: Db): MemberCounts {
    const known = countsOf.get(db)
    // An aggregate that ended does not start again
    if (known !== undefined && !known.health.hasErrors) return known
    const counts = countMembers(db)
    countsOf.set(db, counts)
    return counts
}

/**
 * `hasFailed` is true when the server cannot count: it refuses to count for more than 1,000 groups with members. After a
 * failure the store keeps the old numbers. A failed count starts again with the next mount.
 */
export function useMemberCounts() {
    const db = useDb()
    if (db === null) throw new Error('The member counts need a DataProvider above them')
    // Only at the mount: in each render, a count that always fails would start again without end
    const [counts] = useState(() => sharedCounts(db))
    const hasErrors = () => counts.health.hasErrors
    const hasFailed = useSyncExternalStore(
        onChange => counts.on('health:change', onChange),
        hasErrors,
        hasErrors
    )
    return { counts, hasFailed }
}

/**
 * The number of the members of a group. It is live, and follows a change after about 250 ms. It is undefined before the
 * first answer and after a failure.
 */
export function useMemberCount(groupId: string): number | undefined {
    const { counts, hasFailed } = useMemberCounts()
    const { data, isReady } = useLiveQuery({
        // Not the collection: `counts` stays the same until the unmount
        queryKey: ['member-count', groupId],
        query: q =>
            q
                .from({ count: counts })
                .where(({ count }) => eq(count.group_id, groupId))
                .findOne(),
    })
    if (hasFailed || !isReady) return undefined
    return data?.members ?? 0
}
