// `GET /api/core/reports/email-status`: whether this person can email a report. The screen shows "Email report…" by it.
import { mail, routes } from 'ferrobase:server'
import { isDemoUser } from '@tinycld/core/server/demo'

/** False on a server with no mail service: there `mail` throws `unavailable_here`. */
async function hasMail() {
    try {
        await mail.limits()
        return true
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'unavailable_here') {
            return false
        }
        throw error
    }
}

routes.get('/reports/email-status', async (_request, ctx) => {
    const canSend = (await hasMail()) && !(await isDemoUser(ctx.admin.db, ctx.user.id))
    return Response.json({ canSend })
})
