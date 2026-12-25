/** The package's own objects of `ferrobase:server`. */
export type ReportServer = Pick<typeof import('ferrobase:server'), 'routes'>

const bound = new Set<string>()

// The address is there, and what it does is not built yet
const notBuilt = () => new Response(null, { status: 501 })

/**
 * Makes the addresses `/api/<package>/reports/…` of a package. Only a route of the package can read its collections, so
 * each report of a source runs at the address of the package of the source.
 */
export function bindReportRoutes({ routes }: ReportServer, pkg: string): void {
    if (bound.has(pkg)) return
    bound.add(pkg)
    for (const name of ['run', 'param-options', 'export']) {
        routes.post(`/reports/${name}`, notBuilt)
    }
}
