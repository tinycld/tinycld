import { useFerrobase } from '@ferrobase/client/react'
import type { Context, InitialQueryBuilder, QueryBuilder } from '@tanstack/db'
import { type LiveQueryKey, useLiveQuery } from '@tanstack/react-db'

/**
 * A live query for the rows of the signed-in user. `userId` is never empty in the callback: an empty id is a real value,
 * which matches the rows whose relation is empty. Use `useLiveQuery` when the query does not filter by the user.
 *
 * It works only below `DataProvider`.
 *
 *     const { data: notes } = useMyLiveQuery(
 *         (q, { userId }) => q.from({ note: notesCollection }).where(({ note }) => eq(note.owner, userId)),
 *         { queryKey: ['my-notes'] }
 *     )
 */
export function useMyLiveQuery<TContext extends Context>(
    queryFn: (
        q: InitialQueryBuilder,
        me: { userId: string }
    ) => QueryBuilder<TContext> | undefined | null,
    /**
     * With `queryKey`, the query is not built again in each render to find out if it changed. The key must name each
     * value that the query uses; this hook adds the user.
     */
    options?: { queryKey: LiveQueryKey }
) {
    const { userId } = useFerrobase()
    const queryKey = options ? ['my', userId, ...options.queryKey] : undefined
    return useLiveQuery({ queryKey, query: q => (userId ? queryFn(q, { userId }) : null) })
}
