import { type FerrobaseCollection, ferrobaseSearch } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import { and, eq as is, lte as isAtMost, lt as isBelow } from '@ferrobase/client/schema'
import { eq, lt, lte } from '@tanstack/db'
import { createCollection, useLiveInfiniteQuery, useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { AUDIT_PAGE_SIZE } from '@tinycld/core/client/lib/audit-log-page'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'
import { useMemo, useState } from 'react'

export interface AuditFilter {
    /** From `searchTextOf`. */
    search: string | null
    verb: string | null
    type: string | null
    /** Only the entries before this time. */
    before: number | null
}

type Entries = FerrobaseCollection<typeof schema.audit_logs>

/** The server gives a live query at most 1,000 rows, and each page asks for one row more, to know if there is a next one. */
const MOST_ROWS = 950
/** A search is not read in pages: the server sends all its rows at the start. */
const MOST_FOUND = 200
/** The server gives a connection 8 live searches, so one that no list uses must end soon. */
const SEARCH_GC_MS = 1_000

/** The newest entries that the server finds. `top` is the upper limit in time of the list. */
function searchFor(db: Db, search: string, filter: AuditFilter, limit: number, top?: number) {
    const found = createCollection({
        ...ferrobaseSearch({
            connection: db.connection,
            package: 'core',
            collection: schema.audit_logs,
            text: search,
            where: row =>
                and(
                    ...(filter.verb === null ? [] : [is(row.verb, filter.verb)]),
                    ...(filter.type === null ? [] : [is(row.resource_type, filter.type)]),
                    ...(filter.before === null ? [] : [isBelow(row.created, filter.before)]),
                    ...(top === undefined ? [] : [isAtMost(row.created, top)])
                ),
            orderBy: [
                { field: 'created', direction: 'desc' },
                { field: 'id', direction: 'desc' },
            ],
            limit,
        }),
        gcTime: SEARCH_GC_MS,
    })
    // It has the rows of the collection, and the list only reads them
    return found as unknown as Entries
}

/**
 * The log, the newest entry first, in pages.
 *
 * It is live, but a new entry does not move the rows that a person reads: the list ends at the newest entry of the time
 * when it opened. `hasNew` says that there are newer ones, and `showNew` puts them in the list. The time is the one of
 * the server, because the clock of the device can differ.
 */
export function useAuditLog(filter: AuditFilter) {
    const db = useDb()
    if (db === null) throw new Error('The audit log needs a DataProvider above it')
    const { search, verb, type, before } = filter
    const all: Entries = usePackage('core').collection(schema.audit_logs)
    const key = JSON.stringify([search, verb, type, before])
    const [opened, setOpened] = useState<{ key: string; top: number } | null>(null)
    const top = opened?.key === key ? opened.top : null

    const newestSource = useMemo(() => {
        if (search === null) return all
        return searchFor(db, search, { search, verb, type, before }, 1)
    }, [db, all, search, verb, type, before])
    const olderSource = useMemo(() => {
        if (search === null || top === null) return all
        return searchFor(db, search, { search, verb, type, before }, MOST_FOUND, top)
    }, [db, all, search, verb, type, before, top])

    const newest = useLiveQuery({
        queryKey: ['audit-log-newest', newestSource.id, key],
        query: q => {
            let query = q.from({ entry: newestSource })
            if (verb !== null) query = query.where(({ entry }) => eq(entry.verb, verb))
            if (type !== null) query = query.where(({ entry }) => eq(entry.resource_type, type))
            if (before !== null) query = query.where(({ entry }) => lt(entry.created, before))
            return query.orderBy(({ entry }) => entry.created, 'desc').limit(1)
        },
    })
    const newestAt = newest.data?.[0]?.created ?? 0
    if (newest.isReady && top === null) setOpened({ key, top: newestAt })

    const older = useLiveInfiniteQuery(
        q => {
            // With no `top` yet, no entry is as old
            let query = q
                .from({ entry: olderSource })
                .where(({ entry }) => lte(entry.created, top ?? 0))
            if (verb !== null) query = query.where(({ entry }) => eq(entry.verb, verb))
            if (type !== null) query = query.where(({ entry }) => eq(entry.resource_type, type))
            if (before !== null) query = query.where(({ entry }) => lt(entry.created, before))
            return query
                .orderBy(({ entry }) => entry.created, 'desc')
                .orderBy(({ entry }) => entry.id, 'desc')
        },
        {
            queryKey: ['audit-log-older', olderSource.id, key, top],
            pageSize: AUDIT_PAGE_SIZE,
        }
    )

    const entries = top === null ? [] : older.data
    const most = search === null ? MOST_ROWS : MOST_FOUND
    const isFull = entries.length >= most
    const reload = () => {
        // A search that failed does not start again: the caller mounts the list again
        if (search !== null) return
        const reads = [newest.collection, older.collection].map(query => reloadQuery(all, query))
        Promise.all(reads).catch(error => logFailure('core.audit-log', error))
    }
    return {
        entries,
        isReady: top !== null && older.isReady,
        isError:
            newest.isLoadingError || newest.isCrashed || older.isLoadingError || older.isCrashed,
        /** Reads the log again after a failure. For a search, mount the list again too. */
        reload,
        hasMore: older.hasNextPage && !isFull,
        isLoadingMore: older.isFetchingNextPage,
        loadMore: () => void older.fetchNextPage(),
        /** The list has as many entries as it can have. Older ones need a filter by date. */
        isFull,
        hasNew: top !== null && newestAt > top,
        showNew: () => setOpened({ key, top: newestAt }),
    }
}

export type AuditLog = ReturnType<typeof useAuditLog>
export type AuditEntry = AuditLog['entries'][number]
