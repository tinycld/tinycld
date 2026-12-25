// How a client makes a notification. No client may write the row: see `core/schema/notify.ts`.

import { kv, reject, rpc } from 'ferrobase:server'
import { kindOf } from '@tinycld/core/server/internal/notify/entries'
import { readOwn } from '@tinycld/core/server/internal/notify/own-request'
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

/** For each user. Each call keeps a row until the user deletes it. */
const OWN_LIMIT: RateRule = { name: 'notify-self', limit: 60, windowMs: 60 * 60 * 1000 }

/** Its error names the type, so call it only for a type that is known: another one can be a long text of the client. */
function checkedOwn(pkg: string, request: NotificationRequest): NotificationRequest {
    try {
        return checkedRequest(pkg, request)
    } catch (error) {
        // A call whose memory ended comes here with null. That is no mistake of the caller
        if (!(error instanceof Error)) throw error
        throw reject('bad_notification', error.message)
    }
}

/**
 * A notification for the user who calls, and for nobody else. The job asks for the access as for each other one, so a
 * user gets none of a record that the user cannot read.
 */
export const notifySelf = rpc.define(
    'core.notifySelf',
    async (args: OwnNotification, { user, admin }): Promise<OwnNotificationAnswer> => {
        const own = readOwn(args)
        if (own === null) throw reject('bad_arguments', 'This call is not correct.')
        if (own === 'large_details') {
            throw reject('bad_notification', 'The details of this notification are too large.')
        }
        const { package: pkg, ...request } = own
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
