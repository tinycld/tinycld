import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useTotalUse } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { createPageReader } from '@tinycld/core/client/internal/lib/page-reader'
import { watchUsers } from '@tinycld/core/client/internal/lib/watch-users'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { usersOfPages } from '@tinycld/core/shared/internal/lib/quota/storage-use'
import { useFocusEffect } from 'one'
import { useCallback, useEffect, useRef } from 'react'

type Page = Rpc['core.storageUseByUser']['result']
export type UserUse = Page['users'][number]

const USERS_ON_PAGE = 50

/** What did not load: the list, its next page, or the new read after a change. */
export type LoadProblem = 'list' | 'next' | 'update'

const readPage = (connection: Connection<Rpc>, after: Page['next']): Promise<Page> =>
    connection.call('core.storageUseByUser', {
        limit: USERS_ON_PAGE,
        ...(after && { after }),
    })

/** One more try: then the screen says it, and the user has a button for the next one. */
const shouldTryAgain = (failures: number, error: Error) => !isSessionEnd(error) && failures < 1

/**
 * The users who are not deleted, with the largest use first, in pages. `loadMore` adds the next page.
 *
 * The answer of a function is not live, and a live query of all users is what the pages replace. So the open pages are
 * read again, with the old rows until the end, when the live total of a package changes, after the signal of a change in
 * `users`, and when the screen gets the focus. Only the last one shows a file that got another owner: the total stays.
 *
 * Two mounted Storage screens, as the stack of a device can have, show the same pages, but each one has its own queue.
 * So a read of one can stop a read of the other. This is accepted: the change still shows, and "Show more" gives the page
 * that was lost.
 */
export function useUserPages() {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const db = useDb()
    const { totals } = useTotalUse()
    const query = useInfiniteQuery({
        queryKey: ['core', 'storage-use-by-user', db?.userId],
        // The use of `signal` ends the read of the other pages when the screen closes
        queryFn: ({ pageParam, signal }) => {
            signal.throwIfAborted()
            return readPage(connection, pageParam)
        },
        initialPageParam: null as Page['next'],
        getNextPageParam: ({ next }) => next,
        retry: shouldTryAgain,
        // React Query starts no read by itself, also not at a focus or a reconnect: only the reader does
        enabled: false,
    })
    const { data, error, hasNextPage, fetchNextPage, refetch } = query

    const reader = useRef<ReturnType<typeof createPageReader>>(undefined)
    useEffect(() => {
        if (db === null) return
        const made = createPageReader({
            all: () => refetch(),
            next: () => fetchNextPage(),
            closed: db.closed,
        })
        reader.current = made
        void made.readAll()
        const stopWatch = watchUsers(connection, {
            onChange: made.signal,
            logName: 'core.storage.watch',
        })
        return () => {
            made.close()
            stopWatch()
        }
    }, [connection, db, refetch, fetchNextPage])
    useEffect(() => {
        if (totals !== undefined) reader.current?.signal()
    }, [totals])
    useFocusEffect(useCallback(() => reader.current?.signal(), []))

    const problem = problemOf(query)
    const loadMore = () => void reader.current?.readNext()
    const retry = () => (problem === 'next' ? loadMore() : void reader.current?.readAll())
    return {
        users: usersOfPages(data?.pages ?? []),
        isLoading: query.isFetching,
        hasMore: hasNextPage,
        problem: error === null ? null : problem,
        loadMore,
        retry,
    }
}

function problemOf({
    data,
    isFetchNextPageError,
}: Pick<ReturnType<typeof useInfiniteQuery>, 'data' | 'isFetchNextPageError'>): LoadProblem {
    if (data === undefined) return 'list'
    return isFetchNextPageError ? 'next' : 'update'
}
