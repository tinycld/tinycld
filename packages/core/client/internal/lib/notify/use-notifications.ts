import { FerrobaseError, MAX_WRITE_WAIT_MS } from '@ferrobase/client'
import { useFerrobase, usePackage } from '@ferrobase/client/react'
import { and, createLiveQueryCollection, eq, lte } from '@tanstack/db'
import { isGone, saved } from '@tinycld/core/client/internal/lib/refusals'
import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { logFailure } from '@tinycld/core/client/lib/errors'
import { performMutations, useMutation } from '@tinycld/core/client/lib/mutations'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import schema from '@tinycld/core/schema'

/** The largest number on the bell. For more, it shows this one and a plus. */
const MOST_NAMED = 99
/**
 * The rows that the bell reads. It is one more than the plus needs: when the user reads or dismisses a row, the next one
 * comes only after an answer of the server, and the plus must not go away until then.
 */
const MOST_COUNTED = MOST_NAMED + 2
const MOST_SHOWN = 50
/** The rows of one write of "Mark all read". */
const PART = 200
/** How many times in a row a row can go away between the read and the write. */
const MOST_REFUSALS = 5

const useNotificationRows = () => usePackage('core').collection(schema.notifications)

/** The number of unread notifications, at most `MOST_COUNTED`. `unreadText` gives its text. */
export function useUnreadCount(): number {
    const rows = useNotificationRows()
    const { data } = useMyLiveQuery(
        (q, { userId }) =>
            q
                .from({ row: rows })
                .where(({ row }) =>
                    and(eq(row.user, userId), eq(row.is_dismissed, false), eq(row.is_read, false))
                )
                .orderBy(({ row }) => row.created_at, 'desc')
                .limit(MOST_COUNTED),
        { queryKey: ['notifications', 'unread'] }
    )
    return data?.length ?? 0
}

export function unreadText(count: number): string {
    if (count === 0) return ''
    return count > MOST_NAMED ? `${MOST_NAMED}+` : String(count)
}

function useNewestRows() {
    const rows = useNotificationRows()
    const query = useMyLiveQuery(
        (q, { userId }) =>
            q
                .from({ row: rows })
                .where(({ row }) => and(eq(row.user, userId), eq(row.is_dismissed, false)))
                .orderBy(({ row }) => row.created_at, 'desc')
                .limit(MOST_SHOWN),
        { queryKey: ['notifications', 'newest'] }
    )
    return { rows, query }
}

export type NotificationItem = NonNullable<
    ReturnType<typeof useNewestRows>['query']['data']
>[number]

const NONE: NotificationItem[] = []

/** The newest notifications that the user did not dismiss. */
export function useNewestNotifications() {
    const { rows, query } = useNewestRows()
    const { data, isReady: isSettled, isLoadingError, isCrashed, collection } = query
    const isError = isLoadingError || isCrashed
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(rows, collection)
        } catch (error) {
            logFailure('core.notifications', error)
        }
    }
    return { rows: data ?? NONE, isReady: isSettled && !isError, isError, retry }
}

/** The changes that a user can make in the own notifications. A row that is gone needs no change. */
export function useNotificationMutations() {
    const { userId } = useFerrobase()
    const rows = useNotificationRows()

    const markRead = useMutation({
        mutationKey: ['core', 'notifications', 'read'],
        mutationFn: async (id: string) => {
            if (!rows.has(id)) return
            const change = rows.update(id, row => {
                row.is_read = true
            })
            await saved(change, isGone)
        },
    })
    const dismiss = useMutation({
        mutationKey: ['core', 'notifications', 'dismiss'],
        mutationFn: async (id: string) => {
            if (!rows.has(id)) return
            const change = rows.update(id, row => {
                row.is_dismissed = true
            })
            await saved(change, isGone)
        },
    })

    /** The unread rows up to this time. A live query, because a write needs the rows in the store until it ends. */
    const findUnread = (until: number) =>
        createLiveQueryCollection({
            query: q =>
                q
                    .from({ row: rows })
                    .where(({ row }) =>
                        and(
                            eq(row.user, userId),
                            eq(row.is_dismissed, false),
                            eq(row.is_read, false),
                            lte(row.created_at, until)
                        )
                    )
                    .orderBy(({ row }) => row.created_at, 'desc')
                    .limit(PART),
        })

    /** Reads one part, and says how many rows it had. */
    const readPart = async (until: number): Promise<number> => {
        const found = findUnread(until)
        try {
            const tooLate = () => new FerrobaseError('offline', 'The rows did not come in time')
            const part = await inTime(found.toArrayWhenReady(), MAX_WRITE_WAIT_MS, tooLate)
            const ids = part.map(({ id }) => id)
            if (ids.length === 0) return 0
            await performMutations(function* () {
                yield rows.update(ids, drafts => {
                    for (const draft of drafts) draft.is_read = true
                })
            })
            return ids.length
        } finally {
            await found.cleanup()
        }
    }

    const markAllRead = useMutation({
        mutationKey: ['core', 'notifications', 'read-all'],
        /** `until` is the time of the newest row that the user sees. One that comes later stays unread. */
        mutationFn: async (until: number) => {
            let refusals = 0
            for (let count = PART; count === PART; ) {
                try {
                    count = await readPart(until)
                    refusals = 0
                } catch (error) {
                    // The server saves all rows of a write or none, and one of them went away
                    refusals += 1
                    if (!isGone(error) || refusals === MOST_REFUSALS) throw error
                }
            }
        },
    })

    return { markRead, dismiss, markAllRead }
}
