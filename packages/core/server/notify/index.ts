// The notifications of a package: see "Notification of the server" in CONVERSION.md

export type { Notifications, NotifyOptions } from '@tinycld/core/server/internal/notify/bind'
export { bindNotifications } from '@tinycld/core/server/internal/notify/bind'
export type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
export type { MentionInput } from '@tinycld/core/server/internal/notify/mentions'
export { isMuted } from '@tinycld/core/server/internal/notify/recipient'
export type { NotificationRequest } from '@tinycld/core/server/internal/notify/request'
