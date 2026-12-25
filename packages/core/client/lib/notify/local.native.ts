import { device } from '@tinycld/core/client/internal/lib/notify/device'
import type {
    LocalNotification,
    PlannedNotification,
} from '@tinycld/core/client/internal/lib/notify/local-types'

export type { LocalNotification, PlannedNotification }

// The text of each function is in `local.ts`

export const requestNotificationPermission = (): Promise<boolean> => device.ask()

export const showOsNotification = (notification: LocalNotification): Promise<void> =>
    device.local.show(notification)

export const scheduleNotification = (notification: PlannedNotification): Promise<string | null> =>
    device.local.schedule(notification)

export const cancelNotification = (identifier: string): Promise<void> =>
    device.local.cancel(identifier)

export const cancelAllNotifications = (): Promise<void> => device.local.cancelAll()
