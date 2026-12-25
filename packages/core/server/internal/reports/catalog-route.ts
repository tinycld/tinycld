import { routes } from 'ferrobase:server'
import { ensureReportsCurrent } from '@tinycld/core/server/internal/reports/current'
import { packageAccessOf } from '@tinycld/core/server/pkgaccess'

/** The key of a source is `<package>.<name>`. */
const packageOf = (key: string) => key.slice(0, key.indexOf('.'))

// It shows no record, and only the sources of the packages that the person can open. The check of the sources is large, so
// only a call loads it.
routes.get('/reports/sources', async (_request, ctx) => {
    const [{ reportSources }, { catalogOf }] = await Promise.all([
        import('@tinycld/core/server/internal/reports/engine/sources'),
        import('@tinycld/core/server/internal/reports/engine/sources/catalog'),
    ])
    // The hub asks for the sources when it opens, so it starts the work that new server code needs
    await ensureReportsCurrent()
    const { sources } = reportSources()
    const open = new Set<string>()
    for (const pkg of new Set([...sources.keys()].map(packageOf))) {
        if ((await packageAccessOf(ctx.admin.db, ctx.user, pkg)) !== 'none') open.add(pkg)
    }
    const seen = new Map([...sources].filter(([key]) => open.has(packageOf(key))))
    return Response.json({ sources: catalogOf(seen) })
})
