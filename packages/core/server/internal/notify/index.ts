import { jobs, log, newId, push } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/internal/notify/bind'
import '@tinycld/core/server/internal/notify/deleted-user'

/** The delivery of the notifications of core. Its kinds are in `kinds.ts`. */
export const { notifyUsers, notifyAdministrators, withdrawNotifications } = bindNotifications(
    { jobs, log, newId, push },
    'core'
)
