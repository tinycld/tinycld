// A deleted user keeps the row in `users`, and each mention keeps its person. Only the unread notifications go: nobody but
// that user can read them.

import { hooks, jobs } from 'ferrobase:server'
import { deleteNotifications } from '@tinycld/core/server/internal/notify/withdraw'

const JOB = 'core.notify.deleted_user'

jobs.define<{ user: string }>(JOB, ({ payload, db }) =>
    deleteNotifications({ user: { _eq: payload.user }, is_read: { _eq: false } }, db)
)

// A delete of a user is an update here. No delivery writes a row after it, because each one asks for active users only.
hooks.after('users', 'update', async ({ record }) => {
    if (record.deleted) await jobs.enqueue(JOB, { user: record.id }, { key: record.id })
})
