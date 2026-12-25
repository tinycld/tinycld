/** The package's own objects of `ferrobase:server`. */
export type ReportServer = Pick<typeof import('ferrobase:server'), 'routes'>

// Each package has its own `routes`. By this object and not by the key of a source, a wrong key in one package takes no
// address from another one, and makes no address two times.
const bound = new WeakSet<ReportServer['routes']>()

// The address is there, and what it does is not built yet
const notBuilt = () => new Response(null, { status: 501 })

/**
 * Makes the addresses `/api/<package>/reports/…` of a package. Only a route of the package can read its collections, so
 * each report of a source runs at the address of the package of the source.
 */
export function bindReportRoutes({ routes }: ReportServer): void {
    if (bound.has(routes)) return
    bound.add(routes)
    for (const name of ['run', 'param-options', 'export']) {
        routes.post(`/reports/${name}`, notBuilt)
    }
}
