import { type Connection, FerrobaseError } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useTotalUse } from '@tinycld/core/client/internal/components/settings/storage/use-storage'
import { readAfterSignals } from '@tinycld/core/client/internal/lib/read-after-signals'
import { watchUsers } from '@tinycld/core/client/internal/lib/watch-users'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { QueryRefusal } from '@tinycld/core/client/lib/query-errors'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { usersOfPages } from '@tinycld/core/shared/internal/lib/quota/storage-use'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'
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

interface Reads {
    /** Reads all open pages again. Like `next`, it gives a failure in the state of the query and does not reject. */
    all: () => Promise<unknown>
    next: () => Promise<unknown>
    /** Aborts at a sign-out. */
    closed: AbortSignal
}

/**
 * Each read of the list, one at a time. In React Query a read stops the one that runs, so the next page or a change would
 * be lost.
 */
function createReader({ all, next, closed }: Reads) {
    const end = new AbortController()
    const queue = createWorkQueue(1)

    async function inTurn(work: () => Promise<unknown>) {
        try {
            await queue(end.signal, work)
        } catch (error) {
            // Work that waits at the end does not run
            if (!end.signal.aborted) throw error
        }
    }

    /** Has no effect while an earlier call waits or runs: the end of the list and a button can come many times. */
    function once(work: () => Promise<unknown>) {
        let isAsked = false
        return async () => {
            if (isAsked) return
            isAsked = true
            await inTurn(work)
            isAsked = false
        }
    }

    const { signal, stop } = readAfterSignals({
        inTurn,
        read: all,
        collectMs: COLLECT_MS,
        restMs: REST_MS,
    })
    function close() {
        end.abort()
        stop()
        closed.removeEventListener('abort', close)
    }
    // The hook can stay for a moment after a sign-out
    if (closed.aborted) close()
    else closed.addEventListener('abort', close)
    return { signal, close, readAll: once(all), readNext: once(next) }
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

    const reader = useRef<ReturnType<typeof createReader>>(undefined)
    useEffect(() => {
        if (db === null) return
        const made = createReader({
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
