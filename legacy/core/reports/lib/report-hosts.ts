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

// Every report call (a run, a param's options or labels, a record picker) scopes itself
// here, by the source whose rows the server reads for it. The body is returned as is
// when there is no query, so a source with none keeps the cache keys it always had.
export function withReportQuery<T extends object>(
    body: T,
    sourceKey: string | undefined
): T & { query?: ReportQuery } {
    const query = reportQueryFor(sourceKey)
    return query ? { ...body, query } : body
}

// Sorted, so one query always gives one URL.
export function withQuery(path: string, query: ReportQuery | undefined): string {
    if (!query) return path
    const pairs = Object.keys(query)
        .sort()
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key] ?? '')}`)
    return pairs.length ? `${path}?${pairs.join('&')}` : path
}

// A package that draws its reports on its own routes registers them here. Core's hub then
// lists none of them (they open in the package, inside what the package's route scopes),
// and a core report URL of one of them moves to the package's route.
export type ReportRoutes = {
    report: (reportId: string) => string
    newReport: (sourceKey: string) => string
}

const routes = new Map<string, ReportRoutes>()

export function registerReportRoutes(sourcePrefix: string, entry: ReportRoutes): () => void {
    routes.set(sourcePrefix, entry)
    return () => {
        if (routes.get(sourcePrefix) === entry) routes.delete(sourcePrefix)
    }
}

export function isHostedSource(sourceKey: string | undefined): boolean {
    return entryForSource(routes, sourceKey) !== undefined
}

export function hostedReportPath(sourceKey: string | undefined, reportId: string): string | null {
    return entryForSource(routes, sourceKey)?.report(reportId) ?? null
}

export function hostedNewReportPath(sourceKey: string | undefined): string | null {
    if (!sourceKey) return null
    return entryForSource(routes, sourceKey)?.newReport(sourceKey) ?? null
}

// A row's open target (spec detail.open) is built on the server, which cannot know what
// only the client knows (a part of the package's route that names the reader's current
// scope). A package registers a rewrite for the targets under its route prefix (its first
// path segment); core applies it wherever it opens a target as a screen or a link. Keyed
// by the target, not by the source: core also opens targets where the source is not at
// hand (the record panel's Open as full screen). The record panel itself matches the
// target as the server built it.
export type OpenTargetRewrite = (path: string) => string

const openTargets = new Map<string, OpenTargetRewrite>()

export function registerOpenTarget(pathPrefix: string, rewrite: OpenTargetRewrite): () => void {
    openTargets.set(pathPrefix, rewrite)
    return () => {
        if (openTargets.get(pathPrefix) === rewrite) openTargets.delete(pathPrefix)
    }
}

export function openTargetOf(path: string): string {
    const first = path.split(/[/?#]/)[0] ?? ''
    const rewrite = openTargets.get(first)
    return rewrite ? rewrite(path) : path
}
