// A package whose report rules read a request param it owns (a param that picks which
// of its records a reader sees) registers a getter here for its source prefix. Core adds
// the params to every report call on such a source and keys its caches by them. Core
// never names a package or a param.

export type ReportQuery = Record<string, string>

const queries = new Map<string, () => ReportQuery>()

export function registerReportQuery(sourcePrefix: string, getter: () => ReportQuery): () => void {
    queries.set(sourcePrefix, getter)
    return () => {
        if (queries.get(sourcePrefix) === getter) queries.delete(sourcePrefix)
    }
}

export function entryForSource<T>(map: ReadonlyMap<string, T>, sourceKey: string | undefined) {
    if (!sourceKey) return undefined
    for (const [prefix, value] of map) if (sourceKey.startsWith(prefix)) return value
    return undefined
}

export function reportQueryFor(sourceKey: string | undefined): ReportQuery | undefined {
    const query = entryForSource(queries, sourceKey)?.()
    return query && Object.keys(query).length > 0 ? query : undefined
}

// Sorted, so one query always gives one URL.
export function withQuery(path: string, query: ReportQuery | undefined): string {
    if (!query) return path
    const pairs = Object.keys(query)
        .sort()
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key] ?? '')}`)
    return pairs.length ? `${path}?${pairs.join('&')}` : path
}
