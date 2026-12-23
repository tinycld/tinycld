// The routes with which a visitor reads a published form. No request limit of their own: the limit of Ferrobase for one
// address holds, and a read changes nothing.
import { routes } from 'ferrobase:server'
import { makeChallenge } from '@tinycld/core/server/internal/forms/web/pow'
import { linkedForm, unavailable } from '@tinycld/core/server/internal/forms/web/requests'
import { makeStamp } from '@tinycld/core/server/internal/forms/web/stamp'
import { STAMP_MIN_AGE_MS } from '@tinycld/core/shared/internal/lib/web-forms/proof'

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
