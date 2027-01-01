import { type RouteContext, routes } from 'ferrobase:server'
import { startReportsCurrent } from '@tinycld/core/server/internal/reports/current'
import { packageAccessOf } from '@tinycld/core/server/pkgaccess'
import { packageOfSource } from '@tinycld/core/shared/internal/reports/source-key'

// It shows no record, and only the sources of the packages that the person can open. The check of the sources is large, so
// only a call loads it.
async function catalogFor(ctx: RouteContext) {
    const [{ reportSources }, { catalogOf }] = await Promise.all([
        import('@tinycld/core/server/internal/reports/engine/sources'),
        import('@tinycld/core/server/internal/reports/engine/sources/catalog'),
    ])
    const { sources } = reportSources()
    const open = new Set<string>()
    // Full authority: a caller may not read each field that decides the level. It is safe: the level is of the caller
    for (const pkg of new Set([...sources.keys()].map(packageOfSource))) {
        if ((await packageAccessOf(ctx.admin.db, ctx.user, pkg)) !== 'none') open.add(pkg)
    }
    return catalogOf(new Map([...sources].filter(([key]) => open.has(packageOfSource(key)))))
}

routes.get('/reports/sources', async (_request, ctx) => {
    // The hub asks for the sources when it opens, so it starts the work that new server code needs
    const [sources] = await Promise.all([catalogFor(ctx), startReportsCurrent()])
    return Response.json({ sources })
})
