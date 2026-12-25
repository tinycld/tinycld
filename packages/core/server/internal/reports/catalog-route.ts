import { routes } from 'ferrobase:server'

// It shows no record. The check of the sources is large, so only a call loads it.
routes.get('/reports/sources', async () => {
    const [{ reportSources }, { catalogOf }] = await Promise.all([
        import('@tinycld/core/server/internal/reports/engine/sources'),
        import('@tinycld/core/server/internal/reports/engine/sources/catalog'),
    ])
    return Response.json({ sources: catalogOf(reportSources().sources) })
})
