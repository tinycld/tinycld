import { useQuery } from '@tanstack/react-query'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { refusalOf } from '@tinycld/core/client/lib/server-fetch'
import { useDebouncedValue } from '@tinycld/core/client/lib/use-debounced-value'

const FAILED = 'Search failed'

interface UseApiSearchOptions<TResult> {
    /** The path of a route of the package, such as `/api/widgets/search`. */
    endpoint: string
    /** The parameters of the request. Without it, the text goes in `q`. */
    buildQueryParams?: (query: string) => Record<string, string>
    extractResults: (response: unknown) => TResult[]
    extractTotal?: (response: unknown) => number
    minQueryLength?: number
    debounceMs?: number
}

interface UseApiSearchReturn<TResult> {
    results: TResult[]
    total: number
    isSearching: boolean
    error: string | null
}

/**
 * The search field of one screen, through a route of its package. It waits until the user stops to type, and an answer
 * to an old text never replaces a newer one. It works only below `DataProvider`.
 *
 * `extractResults` and `extractTotal` run one time for each answer, not in the render. When one throws, `error` has a
 * text. The cache holds their result by `endpoint` and parameters, also for another field with the same ones. So they
 * must use only the answer and no state of the component, and must be the same for the same `endpoint` and parameters.
 *
 *     const { results, isSearching, error } = useApiSearch(text, {
 *         endpoint: '/api/widgets/search',
 *         extractResults: response => widgetHits.parse(response).items,
 *     })
 */
export function useApiSearch<TResult>(
    query: string,
    {
        endpoint,
        buildQueryParams = q => ({ q }),
        extractResults,
        extractTotal,
        minQueryLength = 2,
        debounceMs = 300,
    }: UseApiSearchOptions<TResult>
): UseApiSearchReturn<TResult> {
    const serverFetch = useServerFetch()
    const debouncedQuery = useDebouncedValue(query, debounceMs)
    const enabled = debouncedQuery.length >= minQueryLength
    const params = buildQueryParams(debouncedQuery)

    const search = useQuery({
        queryKey: ['api-search', endpoint, params],
        // The two functions run here and not in `select`: a caller gives new ones at each render, and `select` would then
        // run again each time and give a new error, which renders again
        queryFn: async ({ signal }) => {
            const path = `${endpoint}?${new URLSearchParams(params)}`
            const response = await serverFetch(path, { signal })
            if (!response.ok) throw await refusalOf(response, FAILED)
            const answer: unknown = await response.json()
            const results = extractResults(answer)
            const total = extractTotal?.(answer) ?? 0
            // A caller that only casts the answer gives `undefined` for a missing list
            if (!Array.isArray(results)) throw new Error('The answer of the search has no list')
            return { results, total }
        },
        enabled,
        // The user types again, so a second try and a new read at a focus have no use
        retry: false,
        refetchOnWindowFocus: false,
    })

    if (!enabled) return { results: [], total: 0, isSearching: false, error: null }

    return {
        results: search.data?.results ?? [],
        total: search.data?.total ?? 0,
        isSearching: search.isFetching,
        error: search.error ? errorToString(search.error, FAILED) : null,
    }
}
