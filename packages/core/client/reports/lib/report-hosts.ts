// What a package tells core about its reports, as data of the slot `core.reportHost`, and the pure helpers for it. Core
// never names a package or a param.

export type ReportQuery = Record<string, string>

/** A package that draws its reports on its own routes. Each path is without the app prefix and starts with its name. */
export type ReportRoutes = {
    /** The sources that these routes are for. Without it, all sources of the package. */
    hosts?: (sourceKey: string) => boolean
    report: (reportId: string) => string
    newReport: (sourceKey: string) => string
}

/**
 * The default export of an entry of the slot `core.reportHost`. It is about the sources of its own package. Keep the
 * module of the entry small, with no screen code: each report of the package waits for it. A function is called at each
 * use, so a value that changes is seen. A function that throws fails the report, as an entry that does not load.
 */
export interface ReportHostContribution {
    /** The hub lists none of these reports, and core's address of one moves to the route of the package. */
    routes?: ReportRoutes
    /**
     * The params that each call of a report of the source has (a run, an export, a param's options or labels, a record
     * picker): for a package whose sources read a param of the request, such as one that picks which records the reader
     * sees.
     */
    query?: (sourceKey: string) => ReportQuery
    /**
     * A row's open target (spec detail.open) under the name of this package. The server builds it and cannot know what
     * only the client knows (a part of the package's route that names the reader's current scope). Core applies this
     * wherever it opens a target as a screen or a link. It is keyed by the target, not by the source: core also opens
     * targets where the source is not at hand (the record panel's Open as full screen). The record panel itself matches
     * the target as the server built it.
     */
    openTarget?: (path: string) => string
}

// Sorted, so one query always gives one URL.
export function withQuery(path: string, query: ReportQuery | undefined): string {
    if (!query) return path
    const pairs = Object.keys(query)
        .sort()
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(query[key] ?? '')}`)
    return pairs.length ? `${path}?${pairs.join('&')}` : path
}
