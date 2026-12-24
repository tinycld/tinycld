import { type FerrobaseCollection, ferrobaseSearch } from '@ferrobase/client'
import { usePackage } from '@ferrobase/client/react'
import {
    and,
    type FilterExpr,
    eq as is,
    lt as isBelow,
    or as isOneOf,
} from '@ferrobase/client/schema'
import { and as both, eq, lt, lte, or } from '@tanstack/db'
import { createCollection, useLiveInfiniteQuery, useLiveQuery } from '@tanstack/react-db'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { AUDIT_PAGE_SIZE } from '@tinycld/core/client/lib/audit-log-page'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { logFailure } from '@tinycld/core/client/lib/errors'
import schema from '@tinycld/core/schema'
import { useMemo, useState } from 'react'

/**
 * Where a list starts: the entries before `created`, and those of the same time whose id is before `id`. One write gives
 * all its entries the same time, so the time alone cannot go on in the middle of them. With an empty id, the time alone
 * counts.
 */
export interface AuditCursor {
    created: number
    id: string
}

export interface AuditFilter {
    /** From `searchTextOf`. */
    search: string | null
    verb: string | null
    type: string | null
    before: AuditCursor | null
}

type Entries = FerrobaseCollection<typeof schema.audit_logs>

/** The server gives a live query at most 1,000 rows, and each page asks for one row more, to know if there is a next one. */
const MOST_ROWS = 950
/**
 * A search is not read in pages: the server sends all its rows at the start. It can send more: each entry with the same
 * time as the last one comes too, and a new entry does not push an old one out.
 */
const MOST_FOUND = 200
/** The server gives a connection 8 live searches. Each word that a person types is one, so an old one must end soon. */
const SEARCH_GC_MS = 100

/** The newest entries that the server finds. */
function searchFor(db: Db, search: string, { verb, type, before }: AuditFilter) {
    const found = createCollection({
        ...ferrobaseSearch({
            connection: db.connection,
            package: 'core',
            collection: schema.audit_logs,
            text: search,
            where: row => {
                const filters: FilterExpr[] = []
                if (verb !== null) filters.push(is(row.verb, verb))
                if (type !== null) filters.push(is(row.resource_type, type))
                if (before !== null) {
                    const { created, id } = before
                    const isSameWrite = and(is(row.created, created), isBelow(row.id, id))
                    filters.push(isOneOf(isBelow(row.created, created), isSameWrite))
                }
                return and(...filters)
            },
            orderBy: [
                { field: 'created', direction: 'desc' },
                { field: 'id', direction: 'desc' },
            ],
            // One more, to know if there are older ones
            limit: MOST_FOUND + 1,
        }),
        gcTime: SEARCH_GC_MS,
    })
    // It has the rows of the collection, and the list only reads them
    return found as unknown as Entries
}

interface Opened {
    key: string
    top: number
    /**
     * The search left out older entries. A new entry only adds to what the search has, so this can change only when a new
     * connection makes the server search again.
     */
    isCut: boolean
    /** The time of the oldest entry that the search had. Null with no search, and when it found nothing. */
    oldestAt: number | null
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
    const [lastOpened, setOpened] = useState<Opened | null>(null)
    const opened = lastOpened?.key === key ? lastOpened : null
    const top = opened?.top ?? null

    // One search for the list and for the news: both queries below read its rows on the device
    const source = useMemo(
        () => (search === null ? all : searchFor(db, search, { search, verb, type, before })),
        [db, all, search, verb, type, before]
    )

    const newest = useLiveQuery({
        queryKey: ['audit-log-newest', source.id, key],
        query: q => {
            let query = q.from({ entry: source })
            if (verb !== null) query = query.where(({ entry }) => eq(entry.verb, verb))
            if (type !== null) query = query.where(({ entry }) => eq(entry.resource_type, type))
            if (before !== null) {
                query = query.where(({ entry }) =>
                    or(
                        lt(entry.created, before.created),
                        both(eq(entry.created, before.created), lt(entry.id, before.id))
                    )
                )
            }
            return query.orderBy(({ entry }) => entry.created, 'desc').limit(1)
        },
    })
    const newestAt = newest.data?.[0]?.created ?? 0

    // The two oldest entries that the search has. With no search, nobody asks for them.
    const ends = useLiveQuery({
        queryKey: ['audit-log-ends', source.id, search],
        query: q =>
            search === null
                ? null
                : q
                      .from({ entry: source })
                      .orderBy(({ entry }) => entry.created, 'asc')
                      .orderBy(({ entry }) => entry.id, 'asc')
                      .limit(2),
    })
    const [oldest, nextOldest] = ends.data ?? []
    const oldestAt = oldest?.created ?? null
    const hasTooMany = search !== null && source.size > MOST_FOUND
    if (opened === null) {
        if (newest.isReady && (search === null || ends.isReady)) {
            setOpened({ key, top: newestAt, isCut: hasTooMany, oldestAt })
        }
    } else if (opened.oldestAt === null && oldestAt !== null) {
        // It found nothing at the start, and has its first entries now
        setOpened({ ...opened, isCut: hasTooMany, oldestAt })
    } else if (hasTooMany && isLater(oldestAt, opened.oldestAt)) {
        // A new connection: newer entries took the place of old ones. When none of the list is left, no row can move.
        const isAllGone = isLater(nextOldest?.created ?? null, opened.top)
        setOpened({ key, top: isAllGone ? newestAt : opened.top, isCut: true, oldestAt })
    }

    const older = useLiveInfiniteQuery(
        q => {
            // With no `top` yet, no entry is as old
            let query = q.from({ entry: source }).where(({ entry }) => lte(entry.created, top ?? 0))
            if (verb !== null) query = query.where(({ entry }) => eq(entry.verb, verb))
            if (type !== null) query = query.where(({ entry }) => eq(entry.resource_type, type))
            if (before !== null) {
                query = query.where(({ entry }) =>
                    or(
                        lt(entry.created, before.created),
                        both(eq(entry.created, before.created), lt(entry.id, before.id))
                    )
                )
            }
            return query
                .orderBy(({ entry }) => entry.created, 'desc')
                .orderBy(({ entry }) => entry.id, 'desc')
        },
        {
            queryKey: ['audit-log-older', source.id, key, top],
            pageSize: AUDIT_PAGE_SIZE,
        }
    )
    // A page that fails gives no error: the list only stays as long as it was
    const [asked, setAsked] = useState({ list: older.collection, pages: 1 })
    const isNextFailed =
        asked.list === older.collection &&
        asked.pages > older.pages.length &&
        !older.isFetchingNextPage

    // The oldest one of a cut search only shows that there are older ones. "Show older changes" starts with it, so the
    // list is at its end one entry before it.
    const isCut = opened?.isCut === true
    const lastId = older.data.at(-1)?.id
    const isEndOfCut = isCut && (lastId === oldest?.id || lastId === nextOldest?.id)
    const shown = isCut ? older.data.filter(({ id }) => id !== oldest?.id) : older.data
    const entries = top === null ? [] : shown
    const isFull = isEndOfCut || (entries.length >= MOST_ROWS && older.hasNextPage)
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
        /** The word is in more entries than the server looks at, so the same search fails again. */
        isTooWide: search !== null && source.health.error?.code === 'too_many_rows',
        /** Reads the log again after a failure. For a search, mount the list again too. */
        reload,
        hasMore: older.hasNextPage && !isFull,
        isLoadingMore: older.isFetchingNextPage,
        isNextFailed,
        loadMore: () => {
            setAsked({ list: older.collection, pages: older.pages.length + 1 })
            void older.fetchNextPage()
        },
        /** The list has as many entries as it can have. Older ones need a filter by date. */
        isFull,
        hasNew: top !== null && newestAt > top,
        showNew: () => opened && setOpened({ ...opened, top: newestAt }),
    }
}

const isLater = (time: number | null, than: number | null) =>
    time !== null && than !== null && time > than

export type AuditLog = ReturnType<typeof useAuditLog>
export type AuditEntry = AuditLog['entries'][number]
