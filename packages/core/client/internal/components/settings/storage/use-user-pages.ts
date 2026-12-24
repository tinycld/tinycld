import { type Connection, FerrobaseError } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { type QueryClient, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useTotalUse } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { readAfterSignals } from '@tinycld/core/client/internal/lib/read-after-signals'
import { watchUsers } from '@tinycld/core/client/internal/lib/watch-users'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { QueryRefusal } from '@tinycld/core/client/lib/query-errors'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { usersOfPages } from '@tinycld/core/shared/internal/lib/quota/storage-use'
import { useFocusEffect } from 'one'
import { useCallback, useEffect, useRef } from 'react'

type Page = Rpc['core.storageUseByUser']['result']
export type UserUse = Page['users'][number]

const USERS_ON_PAGE = 50

/** Changes that come in this time give one new read. */
const COLLECT_MS = 300
/** Each open page is a call, and an app that stores many files changes the total many times. */
const REST_MS = 2_000

/** What did not load: the list, its next page, or the new read after a change. `tooMany` has no use of a new try. */
export type LoadProblem = 'list' | 'next' | 'update' | 'tooMany'

const keyOf = (userId: string | undefined) => ['core', 'storage-use-by-user', userId]

async function readPage(connection: Connection<Rpc>, after: Page['next']): Promise<Page> {
    try {
        return await connection.call('core.storageUseByUser', {
            limit: USERS_ON_PAGE,
            ...(after && { after }),
        })
    } catch (error) {
        if (error instanceof FerrobaseError && error.reason === 'too_many_users') {
            throw new QueryRefusal('the list of the storage has too many users')
        }
        throw error
    }
}

/** One more try: then the screen says it, and the user has a button for the next one. */
const shouldTryAgain = (failures: number, error: Error) =>
    !isSessionEnd(error) && !(error instanceof QueryRefusal) && failures < 1

/**
 * Waits until no read of the list runs. A new one would stop it, and the next page or the change would be lost. Not with
 * `refetchQueries`: it skips a query with no screen and returns at once, so this loop would block the app.
 */
async function settle(queryClient: QueryClient, queryKey: readonly unknown[]) {
    const query = queryClient.getQueryCache().find({ queryKey, exact: true })
    while (query?.state.fetchStatus === 'fetching') {
        // The state of the query has the failure
        await query.promise?.catch(() => undefined)
    }
}

/**
 * The users who are not deleted, with the largest use first, in pages. `loadMore` adds the next page.
 *
 * The answer of a function is not live, and a live query of all users is what the pages replace. So the open pages are
 * read again, with the old rows until the end, when the live total of a package changes, after the signal of a change in
 * `users`, and when the screen gets the focus. Only the last one shows a file that got another owner: the total stays.
 */
export function useUserPages() {
    // The app has one type of connection, which knows no function
    const connection = useFerrobase().connection as Connection<Rpc>
    const queryClient = useQueryClient()
    const userId = useDb()?.userId
    const { totals } = useTotalUse()
    const query = useInfiniteQuery({
        queryKey: keyOf(userId),
        queryFn: ({ pageParam }) => readPage(connection, pageParam),
        initialPageParam: null as Page['next'],
        getNextPageParam: ({ next }) => next,
        retry: shouldTryAgain,
    })
    const { data, error, hasNextPage, fetchNextPage, refetch } = query

    const markOld = useRef<() => void>(undefined)
    useEffect(() => {
        const queryKey = keyOf(userId)
        const { signal, stop } = readAfterSignals({
            settle: () => settle(queryClient, queryKey),
            read: () => queryClient.refetchQueries({ queryKey, exact: true }),
            collectMs: COLLECT_MS,
            restMs: REST_MS,
        })
        const close = watchUsers(connection, { onChange: signal, logName: 'core.storage.watch' })
        markOld.current = signal
        return () => {
            stop()
            close()
        }
    }, [connection, queryClient, userId])
    useEffect(() => {
        if (totals !== undefined) markOld.current?.()
    }, [totals])
    useFocusEffect(useCallback(() => markOld.current?.(), []))

    const isLoadingMore = useRef(false)
    const loadMore = useCallback(async () => {
        if (isLoadingMore.current) return
        isLoadingMore.current = true
        await settle(queryClient, keyOf(userId))
        await fetchNextPage()
        isLoadingMore.current = false
    }, [queryClient, userId, fetchNextPage])

    const problem = problemOf(query)
    const retry = () => void (problem === 'next' ? loadMore() : refetch({ cancelRefetch: false }))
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
    error,
    isFetchNextPageError,
}: Pick<
    ReturnType<typeof useInfiniteQuery>,
    'data' | 'error' | 'isFetchNextPageError'
>): LoadProblem {
    if (error instanceof QueryRefusal) return 'tooMany'
    if (data === undefined) return 'list'
    return isFetchNextPageError ? 'next' : 'update'
}
