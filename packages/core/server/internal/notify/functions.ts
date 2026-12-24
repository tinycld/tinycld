// How a client makes a notification. No client may write the row: see `core/schema/notify.ts`.

import { kv, reject, rpc } from 'ferrobase:server'
import { kindOf } from '@tinycld/core/server/internal/notify/entries'
import { ownSenderOf } from '@tinycld/core/server/internal/notify/own-senders'
import {
    checkedRequest,
    type NotificationRequest,
} from '@tinycld/core/server/internal/notify/request'
import { allowRequest, type RateRule } from '@tinycld/core/server/rate-limit'
import type {
    OwnNotification,
    OwnNotificationAnswer,
} from '@tinycld/core/shared/internal/lib/notify/own-notification'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** For each user. Each call keeps a row until the user deletes it. */
const OWN_LIMIT: RateRule = { name: 'notify-self', limit: 60, windowMs: 60 * 60 * 1000 }

/** The log has the record of a delivery that fails, so it must not be a text of the user. */
const COLLECTION = /^([a-z][a-z0-9]*\/)?[a-z][a-z0-9_]*$/
const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/

// Strict, so that a call that names a user is refused, and does not go to the caller by mistake
const ownSchema: z.ZodType<OwnNotification> = z.strictObject({
    package: z.string(),
    type: z.string(),
    title: z.string(),
    body: z.string().optional(),
    path: z.string().optional(),
    record: z
        .strictObject({ collection: z.string().regex(COLLECTION), id: z.string().regex(ULID) })
        .optional(),
    details: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
        .optional(),
})

/** Its error names the type, so call it only for a type that is known: another one can be a long text of the client. */
function checkedOwn(pkg: string, request: NotificationRequest): NotificationRequest {
    try {
        return checkedRequest(pkg, request)
    } catch (error) {
        const message = error instanceof Error ? error.message : 'This notification is not correct.'
        throw reject('bad_notification', message)
    }
}

/**
 * A notification for the user who calls, and for nobody else. The job asks for the access as for each other one, so a
 * user gets none of a record that the user cannot read.
 */
export const notifySelf = rpc.define(
    'core.notifySelf',
    async (args: OwnNotification, { user, admin }): Promise<OwnNotificationAnswer> => {
        const { success, data } = ownSchema.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This call is not correct.')
        const { package: pkg, ...request } = data
        const send = ownSenderOf(pkg)
        if (send === undefined || kindOf(pkg, request.type) === undefined) {
            throw reject('unknown_notification', 'The package has no notification of this type.')
        }
        const checked = checkedOwn(pkg, request)
        // Full authority only for the count
        if (!(await allowRequest({ db: admin.db, kv }, OWN_LIMIT, user.id))) {
            throw reject('too_many_requests', 'Too many notifications. Try again later.')
        }
        await send(user.id, checked)
        return { queued: true }
    }
)
