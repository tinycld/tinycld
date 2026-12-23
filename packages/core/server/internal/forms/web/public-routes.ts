// The routes with which a visitor reads a published form. No request limit of their own: the limit of Ferrobase for one
// address holds, and a read changes nothing.
import { type RouteContext, routes } from 'ferrobase:server'
import { makeChallenge } from '@tinycld/core/server/internal/forms/web/pow'
import { livePublication } from '@tinycld/core/server/internal/forms/web/publications'
import { refusal } from '@tinycld/core/server/internal/forms/web/requests'
import { makeStamp } from '@tinycld/core/server/internal/forms/web/stamp'
import { STAMP_MIN_AGE_MS } from '@tinycld/core/shared/internal/lib/web-forms/proof'

function linkedForm(ctx: RouteContext<true>) {
    // A visitor has no session, so no rule can give them the form. The token of the link is the access: it names one
    // publication, and each route answers only with what a visitor of that form may see
    return livePublication(ctx.admin.db, ctx.params.token)
}

// The same for each cause, so that a visitor cannot tell a form that is off from a link that never was
const unavailable = () => refusal(404, 'form_unavailable', 'This form is not available')

routes.get(
    '/forms/public/:token',
    async (_request, ctx) => {
        const live = await linkedForm(ctx)
        if (live === null) return unavailable()
        const { publication, form, definition } = live
        return Response.json({
            name: form.name,
            confirmation: publication.confirmation,
            slug: form.slug,
            definition,
            requirePow: publication.require_pow,
            maxUploadMb: publication.max_upload_mb,
            stamp: await makeStamp(publication.id),
            minDelayMs: STAMP_MIN_AGE_MS,
        })
    },
    { public: true }
)

routes.get(
    '/forms/public/:token/challenge',
    async (_request, ctx) => {
        const live = await linkedForm(ctx)
        if (!live?.publication.require_pow) return unavailable()
        return Response.json(await makeChallenge(live.publication.id))
    },
    { public: true }
)
