import { db, secrets } from 'ferrobase:server'
import { provideWebhookSource } from '@tinycld/core/server/webhooks/registry'
import { z } from 'zod'

const delivery = z.object({ gizmo: z.string(), title: z.string().min(1) })

provideWebhookSource('probe', {
    secret: () => secrets.get('probe'),
    // Safe to repeat: a second run writes the same title
    async handle({ body }) {
        const { gizmo, title } = delivery.parse(JSON.parse(body))
        await db.update('automationstub/gizmos', gizmo, { title })
    },
})
