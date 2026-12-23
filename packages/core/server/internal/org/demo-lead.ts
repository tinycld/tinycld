import { kv, reject, routes } from 'ferrobase:server'
import { allowRequest, tooManyRequests } from '@tinycld/core/server/rate-limit'
import { emailSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

// A visitor with no session writes a row, so the whole server takes only this many
const LEAD_LIMIT = { name: 'demo-lead', limit: 20, windowMs: 3_600_000 }

const REASON_LENGTH = 2_000
const USER_AGENT_LENGTH = 500
/** The longest address that mail can use. */
const EMAIL_LENGTH = 254

/**
 * The first `length` characters of a text that a visitor wrote. The database refuses a NUL character, and no other
 * control character than a tab or a line break is of use. Half of a surrogate pair at the cut goes away, and each other
 * half becomes U+FFFD.
 */
const clean = (text: string, length: number) =>
    text
        .replace(/[^\P{Cc}\t\n]/gu, '')
        .slice(0, length)
        .replace(/[\ud800-\udbff]$/, '')
        .toWellFormed()

const leadSchema = z.object({
    email: emailSchema.pipe(z.string().max(EMAIL_LENGTH)),
    reason: z.string().nullish(),
    source: z.enum(['intro_modal', 'banner_link']).catch('intro_modal'),
})

function parseLead(body: string) {
    const invalidBody = () => reject('invalid_body', 'This form cannot be read.')
    let json: unknown
    try {
        json = JSON.parse(body)
    } catch {
        throw invalidBody()
    }
    const { data, error } = leadSchema.safeParse(json)
    if (data !== undefined) return data
    if (error.issues.some(({ path }) => path[0] === 'email')) {
        throw reject('invalid_email', 'Enter a valid email address', { field: 'email' })
    }
    throw invalidBody()
}

routes.post(
    '/demo/lead',
    async (request, ctx) => {
        // Not in `parseLead`: a body that is too large keeps the answer of the server
        const lead = parseLead(await request.text())
        // Full authority: no user, so no rule can permit the count or the row. It is safe: the row has only checked
        // values, the limit bounds the rows, and the answer has no data.
        const { db } = ctx.admin
        if (!(await allowRequest({ db, kv }, LEAD_LIMIT, 'server'))) {
            return tooManyRequests(LEAD_LIMIT.windowMs)
        }
        const userAgent = request.headers.get('user-agent')
        await db.create('core/demo_leads', {
            email: lead.email,
            reason: clean(lead.reason ?? '', REASON_LENGTH) || null,
            source: lead.source,
            user_agent: clean(userAgent ?? '', USER_AGENT_LENGTH) || null,
            created: Date.now(),
        })
        return new Response(null, { status: 204 })
    },
    { public: true }
)
