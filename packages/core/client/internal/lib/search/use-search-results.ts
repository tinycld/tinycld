import type { Connection } from '@ferrobase/client'
import { useFerrobase } from '@ferrobase/client/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { problemOf } from '@tinycld/core/client/internal/lib/search/search-texts'
import { reportQueryError } from '@tinycld/core/client/lib/query-errors'
import { useDebouncedValue } from '@tinycld/core/client/lib/use-debounced-value'
import type { SearchPackage } from '@tinycld/core/shared/internal/lib/search/build-sections'
import { parseQuery } from '@tinycld/core/shared/internal/lib/search/parse-query'
import { runSearch, type SearchResult } from '@tinycld/core/shared/internal/lib/search/run-search'
import type { SearchAnswer, SearchRequest } from '@tinycld/core/shared/lib/search/types'

const DEBOUNCE_MS = 250
const MAX_ROWS_OF_PACKAGE = 20

/** Each package with a search has this function. Core cannot name them, so no generated type has it. */
type SearchRpc = Record<`${string}.search`, { args: SearchRequest; result: SearchAnswer }>

interface FoundRows {
    /** The search of these rows: while the next one runs, the rows of the last one stay. */
    searchId: string
    result: SearchResult
}

const NOTHING: SearchResult = { rows: [], failed: [], tooMany: [], more: [] }

/** Only what is in `names`: a chip counts at once, and not only after the next answer. */
function resultIn(result: SearchResult, names: readonly string[]): SearchResult {
    const isIn = (name: string) => names.includes(name)
    return {
        rows: result.rows.filter(row => isIn(row.package)),
        failed: result.failed.filter(isIn),
        tooMany: result.tooMany.filter(isIn),
        more: result.more.filter(isIn),
    }
}

/** Reads a text with the names of the packages that it searches. */
function readSearch(text: string, packages: readonly SearchPackage[]) {
    const names = packages.map(({ name }) => name)
    const query = parseQuery(text, names)
    const { chips, include, exclude } = query
    const scope = chips.length > 0 ? chips : names
    return { query, scope, id: JSON.stringify([include, exclude, scope]) }
}

/** Searches `packages` some time after the last key. The rows come package by package. */
export function useSearchResults(text: string, packages: readonly SearchPackage[]) {
    const { userId, connection } = useFerrobase()
    const queryClient = useQueryClient()
    const typed = readSearch(text, packages)
    // The text and not the terms: these are a new object in each render, and the timer would start again each time
    const asked = readSearch(useDebouncedValue(text, DEBOUNCE_MS), packages)
    const problem = problemOf(typed.query)
    const canAsk = problem === null && problemOf(asked.query) === null

    // The first part is the only one in the log. The others have the text of the user.
    const queryKey = ['core.search', userId, asked.id]
    const { data, isFetching, isError } = useQuery({
        queryKey,
        queryFn: async ({ signal }): Promise<FoundRows> => {
            const searches = connection as Connection<SearchRpc>
            const { include, exclude } = asked.query
            const result = await runSearch({
                call: (name, args) =>
                    searches.call(name as `${string}.search`, args as SearchRequest),
                packages: packages.filter(({ name }) => asked.scope.includes(name)),
                request: { include, exclude, limit: MAX_ROWS_OF_PACKAGE },
                onPart: part =>
                    queryClient.setQueryData<FoundRows>(queryKey, {
                        searchId: asked.id,
                        result: part,
                    }),
                // The search itself does not fail then, so the handler of the queries does not see it
                onFailure: (name, error) => reportQueryError(error, [`core.search.${name}`]),
                signal,
            })
            return { searchId: asked.id, result }
        },
        enabled: canAsk,
        // Rows are of one moment: the next opening asks again
        gcTime: 0,
        // A new text is too short for one letter, and the query of the last text then stops and starts: it must not ask again
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
        refetchOnWindowFocus: false,
        // With no network, each package fails after its time, and the notes say it
        networkMode: 'always',
        // The rows of the last text stay, but not those of the last user
        placeholderData: (last, lastQuery) =>
            lastQuery?.queryKey[1] === userId ? last : undefined,
    })

    const found = isError ? { ...NOTHING, failed: asked.scope } : (data?.result ?? NOTHING)
    return {
        typed: typed.query,
        problem,
        result: problem === null ? resultIn(found, typed.scope) : NOTHING,
        /** While it is not `searchId`, the rows are those of the last text. */
        typedId: typed.id,
        searchId: data?.searchId ?? '',
        isSearching: problem === null && (typed.id !== asked.id || isFetching),
    }
}
