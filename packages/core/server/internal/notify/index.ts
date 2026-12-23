import { jobs, log, newId, push } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/internal/notify/bind'

/** The delivery of the notifications of core. Its kinds are in `kinds.ts`. */
export const { notifyUsers, notifyAdministrators, withdrawNotifications } = bindNotifications(
    { jobs, log, newId, push },
    'core'
)
