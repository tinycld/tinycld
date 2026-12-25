import {
    entryForSource,
    type ReportHostContribution,
    type ReportQuery,
    type ReportRoutes,
} from '@tinycld/core/client/reports/lib/report-hosts'

/** The entries of `core.reportHost` of all packages, as core asks them. */
export function reportHostsOf(contributions: readonly ReportHostContribution[]) {
    const routes = new Map<string, ReportRoutes>()
    const queries = new Map<string, () => ReportQuery>()
    const openTargets = new Map<string, (path: string) => string>()
    // In the order of the slot, and the first entry of a prefix wins
    for (const { sourcePrefix, routes: ofPackage, query, openTargets: targets } of contributions) {
        if (ofPackage && !routes.has(sourcePrefix)) routes.set(sourcePrefix, ofPackage)
        if (query && !queries.has(sourcePrefix)) queries.set(sourcePrefix, query)
        if (targets && !openTargets.has(targets.prefix)) {
            openTargets.set(targets.prefix, targets.rewrite)
        }
    }
    const queryFor = (sourceKey: string | undefined): ReportQuery | undefined => {
        const query = entryForSource(queries, sourceKey)?.()
        return query && Object.keys(query).length > 0 ? query : undefined
    }
    return {
        queryFor,
        // Every call of a report scopes itself here, by the source whose rows the server reads for it. The body is
        // returned as is when there is no query, so a source with none keeps the cache keys it always had.
        withQuery<T extends object>(
            body: T,
            sourceKey: string | undefined
        ): T & { query?: ReportQuery } {
            const query = queryFor(sourceKey)
            return query ? { ...body, query } : body
        },
        isHosted: (sourceKey: string | undefined) =>
            entryForSource(routes, sourceKey) !== undefined,
        reportPath: (sourceKey: string | undefined, reportId: string) =>
            entryForSource(routes, sourceKey)?.report(reportId) ?? null,
        newReportPath: (sourceKey: string | undefined) =>
            sourceKey ? (entryForSource(routes, sourceKey)?.newReport(sourceKey) ?? null) : null,
        openTargetOf(path: string): string {
            const first = path.split(/[/?#]/)[0] ?? ''
            return openTargets.get(first)?.(path) ?? path
        },
    }
}

export type ReportHosts = ReturnType<typeof reportHostsOf>
