// What a package tells core about its reports, as data of the slot `core.reportHost`, and the pure helpers for it. Core
// never names a package or a param.

export type ReportQuery = Record<string, string>

/** A package that draws its reports on its own routes. Each path is without the app prefix and starts with its name. */
export type ReportRoutes = {
    report: (reportId: string) => string
    newReport: (sourceKey: string) => string
}

// A row's open target (spec detail.open) is built on the server, which cannot know what only the client knows (a part
// of the package's route that names the reader's current scope). Core applies the rewrite wherever it opens a target as
// a screen or a link. Keyed by the target, not by the source: core also opens targets where the source is not at hand
// (the record panel's Open as full screen). The record panel itself matches the target as the server built it.
export type OpenTargets = {
    /** The first segment of the targets to rewrite. */
    prefix: string
    rewrite: (path: string) => string
}

/**
 * The default export of an entry of the slot `core.reportHost`. Keep the module of the entry small, with no screen code:
 * each screen of a report waits for it. A getter is called at each use, so a value that changes is seen.
 */
export interface ReportHostContribution {
    /** The start of the keys of the sources that this is about, such as `zoo.`. */
    sourcePrefix: string
    /** The hub lists none of these reports, and core's address of one moves to the route of the package. */
    routes?: ReportRoutes
    /**
     * The params that each call of a report of these sources has (a run, an export, a param's options or labels, a record
     * picker):
     * for a package whose sources read a param of the request, such as one that picks which records the reader sees.
     */
    query?: () => ReportQuery
    openTargets?: OpenTargets
}

export function entryForSource<T>(map: ReadonlyMap<string, T>, sourceKey: string | undefined) {
    if (!sourceKey) return undefined
    for (const [prefix, value] of map) if (sourceKey.startsWith(prefix)) return value
    return undefined
}

// Sorted, so one query always gives one URL.
export function withQuery(path: string, query: ReportQuery | undefined): string {
    if (!query) return path
    const pairs = Object.keys(query)
        .sort()
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key] ?? '')}`)
    return pairs.length ? `${path}?${pairs.join('&')}` : path
}
