// A deleted user keeps the row in `users`, and each mention keeps its person. Only the unread notifications go: nobody but
// that user can read them.

import { jobs, type OffboardContext } from 'ferrobase:server'
import { deleteNotifications } from '@tinycld/core/server/internal/notify/withdraw'

const JOB = 'core.notify.deleted_user'

jobs.define<{ user: string }>(JOB, ({ payload, db }) =>
    deleteNotifications({ user: { _eq: payload.user }, is_read: { _eq: false } }, db)
)

/**
 * For the `hooks.offboard` of core. It deletes the unread notifications of the leaver. The job commits with the delete of
 * the user, so a stop of the server does not lose it, and a refusal or a dry run drops it. The deletes are not in the
 * transaction: thousands of them can pass the limit of the hook, and then the delete of the user fails.
 *
 * No delivery writes a row after the delete of the user, because each one asks for active users only.
 */
export async function offboardNotifications({
    user,
}: Pick<OffboardContext, 'user'>): Promise<void> {
    await jobs.enqueue(JOB, { user: user.id }, { key: user.id })
}
