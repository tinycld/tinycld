import { useQuery } from '@tanstack/react-query'
import {
    fetchCatalog,
    isTransientRunError,
} from '@tinycld/core/client/internal/reports/lib/run-client'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import type { CatalogSource } from '@tinycld/core/shared/internal/reports/types'
import { useMemo } from 'react'

export const CATALOG_QUERY_KEY = ['reports', 'sources'] as const
const NO_SOURCES: CatalogSource[] = []

// The registry changes only when the server restarts with other packages, so the
// catalog is kept for minutes, not fetched per screen.
export function useReportCatalog() {
    const serverFetch = useServerFetch()
    const query = useQuery({
        queryKey: CATALOG_QUERY_KEY,
        queryFn: ({ signal }) => fetchCatalog(serverFetch, signal),
        staleTime: 5 * 60_000,
        retry: (count, error) => count < 2 && isTransientRunError(error),
    })
    const sources = query.data ?? NO_SOURCES
    // One map per catalog answer, so a memo keyed on it (the builder's schema) holds.
    const byKey: ReadonlyMap<string, CatalogSource> = useMemo(
        () => new Map(sources.map(source => [source.key, source])),
        [sources]
    )
    return {
        sources,
        byKey,
        // A refetch that fails keeps the catalog that was loaded before
        isReady: query.data !== undefined,
        isError: query.isError && query.data === undefined,
        retry: () => void query.refetch(),
    }
}
