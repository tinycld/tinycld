// An owner or an admin asks which saved reports cannot run. It checks them now, and writes their marks.
import { routes } from 'ferrobase:server'

const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin'])

const refused = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })

routes.post('/reports/validate', async (request, ctx) => {
    if (!MANAGERS.has(ctx.user.role)) {
        return refused(403, 'forbidden', 'Only an owner or an admin can check all reports.')
    }
    const { validateSaved } = await import('@tinycld/core/server/internal/reports/validate')
    const body = await request.json().catch(() => null)
    // Full authority: it checks and marks each report, also the drafts of others. The caller is an owner or an admin, and
    // `ctx.db` decides what the answer names
    const answer = await validateSaved(ctx.admin.db, ctx.db, body)
    if (answer === null) return refused(400, 'invalid_request', 'The body is no JSON object.')
    return Response.json(answer)
})
