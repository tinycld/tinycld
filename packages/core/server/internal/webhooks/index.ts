import { jobs, routes } from 'ferrobase:server'
import {
    DELIVERY_ATTEMPTS,
    DELIVERY_JOB,
    type DeliveryPayload,
    deliver,
} from '@tinycld/core/server/internal/webhooks/deliver'
import { receive } from '@tinycld/core/server/internal/webhooks/receive'

jobs.define<DeliveryPayload>(DELIVERY_JOB, deliver, { attempts: DELIVERY_ATTEMPTS })

// Public, because an outside server has no session: the signature is the proof of the sender. No page of a browser can
// use the session of a user here, because a route sees no cookie. Full authority: no client may write a delivery, and
// `receive` stores one only after it checked the signature.
routes.post(
    '/webhooks/:source',
    (request, ctx) => receive(request, ctx.params.source ?? '', ctx.admin.db),
    { public: true }
)
