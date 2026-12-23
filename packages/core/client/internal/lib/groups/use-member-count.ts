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
 * The number of the members of a group. It is live, and follows a change after about 250 ms. It is undefined before the
 * first answer, and when the server cannot count: it refuses to count for more than 1,000 groups with members. A failed
 * count starts again with the next mount.
 */
export function useMemberCount(groupId: string): number | undefined {
    const db = useDb()
    if (db === null) throw new Error('useMemberCount needs a DataProvider above it')
    // Only at the mount: in each render, a count that always fails would start again without end
    const [counts] = useState(() => sharedCounts(db))
    // After a failure the store keeps the old numbers
    const hasErrors = () => counts.health.hasErrors
    const isStopped = useSyncExternalStore(
        onChange => counts.on('health:change', onChange),
        hasErrors,
        hasErrors
    )
    const { data, isReady } = useLiveQuery(q =>
        q
            .from({ count: counts })
            .where(({ count }) => eq(count.group_id, groupId))
            .findOne()
    )
    if (isStopped || !isReady) return undefined
    return data?.members ?? 0
}
