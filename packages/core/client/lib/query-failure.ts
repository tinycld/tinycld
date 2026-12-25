import { reloadQuery } from '@tinycld/core/client/internal/lib/reload-query'
import { logFailure } from '@tinycld/core/client/lib/errors'

type Source = Parameters<typeof reloadQuery>[0]
type LiveQuery = Parameters<typeof reloadQuery>[1]

/** The part of the answer of `useLiveQuery` that tells of a failure. */
interface QueryAnswer {
    isLoadingError: boolean
    isCrashed: boolean
    collection: LiveQuery
}

/**
 * Whether a live query failed, and `retry`, which reads its rows again. Without it, a list whose read failed looks empty.
 * `source` is the collection that the query reads, and `context` names the query in the log.
 *
 *     const { data, isLoading, ...query } = useLiveQuery(…)
 *     const { isError, retry } = queryFailure(orders, query, 'widgets.orders')
 */
export function queryFailure(source: Source, query: QueryAnswer, context: string) {
    const retry = async (): Promise<void> => {
        try {
            await reloadQuery(source, query.collection)
        } catch (error) {
            logFailure(context, error)
        }
    }
    return { isError: query.isLoadingError || query.isCrashed, retry }
}
