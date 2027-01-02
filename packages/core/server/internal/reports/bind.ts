import type { RouteContext } from 'ferrobase:server'

/** The package's own objects of `ferrobase:server`. */
export type ReportServer = Pick<typeof import('ferrobase:server'), 'routes'>

export type ReportRoute = 'run' | 'param-options' | 'export' | 'email'
type Handler = (request: Request, ctx: RouteContext) => Promise<Response>

// The entry of a package reaches this file, so it cannot import code of core that needs `ferrobase:server`. The entry of core
// gives that code here at its load. A handler gets the `ctx` of the package, which has the collections of the package and the
// rights of the caller.
const handlers = new Map<ReportRoute, Handler>()

export const provideReportHandler = (name: ReportRoute, handler: Handler) =>
    void handlers.set(name, handler)

// Each package has its own `routes`. By this object and not by the key of a source, a wrong key in one package takes no
// address from another one, and makes no address two times.
const bound = new WeakSet<ReportServer['routes']>()

const ROUTES: readonly ReportRoute[] = ['run', 'param-options', 'export', 'email']

/**
 * Makes the addresses `/api/<package>/reports/…` of a package. Only a route of the package can read its collections, so
 * each report of a source runs at the address of the package of the source.
 */
export function bindReportRoutes({ routes }: ReportServer): void {
    if (bound.has(routes)) return
    bound.add(routes)
    for (const name of ROUTES) {
        routes.post(
            `/reports/${name}`,
            (request, ctx) => {
                // The entry of core gives each handler at its load, before the first request
                const handler = handlers.get(name)
                if (!handler) throw new Error(`core has no handler for the report address ${name}`)
                return handler(request, ctx)
            },
            // A large file and a slow client need more time than the 10 s of another call
            { stream: name === 'export' || name === 'email' }
        )
    }
}
