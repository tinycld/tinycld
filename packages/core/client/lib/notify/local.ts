import {
    cancelAllTimers,
    cancelTimer,
    showInBrowser,
    startTimer,
} from '@tinycld/core/client/internal/lib/notify/browser-notifications'
import type {
    LocalNotification,
    PlannedNotification,
} from '@tinycld/core/client/internal/lib/notify/local-types'

export type { LocalNotification, PlannedNotification }

/**
 * Asks the user for the permission to show notifications, one time. Call it only from a press, with a text beside the
 * button that says what the notifications are for. After a refusal it gives false at once: only the settings of the phone
 * or the browser can change it. The other functions here never ask.
 */
export async function requestNotificationPermission(): Promise<boolean> {
    if (typeof Notification === 'undefined') return false
    if (Notification.permission !== 'default') return Notification.permission === 'granted'
    return (await Notification.requestPermission()) === 'granted'
}

/** Shows a notification of the system now. With no signed-in user or no permission it does nothing. */
export async function showOsNotification(notification: LocalNotification): Promise<void> {
    showInBrowser(notification)
}

/**
 * Plans a notification for the signed-in user, and gives its identifier. Null when no user is signed in or the user gave
 * no permission. A time in the past shows it at once. A sign-out takes the planned ones of the user away.
 *
 * On a phone it also comes when the app is closed. Android can bring it some minutes late, and iOS keeps only the 64 next
 * ones of the app. On the web it comes only while the page is open.
 */
export async function scheduleNotification(
    notification: PlannedNotification
): Promise<string | null> {
    return startTimer(notification)
}

export async function cancelNotification(identifier: string): Promise<void> {
    cancelTimer(identifier)
}

/** Cancels all planned notifications of the signed-in user on this server, also those of other packages. */
export async function cancelAllNotifications(): Promise<void> {
    cancelAllTimers()
}
