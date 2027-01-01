import { useNotificationPreferences } from '@tinycld/core/client/internal/lib/notify/use-notification-preferences'

/**
 * Is a type of notification switched on for the signed-in user, live. A type is on until the user switches it off in
 * Settings → Notifications. `notifyUsers` of the server asks this itself: ask here only for a notification that the
 * app plans on the device.
 *
 * `isReady` is false while the switches are not read, also with no signed-in user and after a load that failed. `isOn`
 * is then true and says nothing, so plan only when both are true.
 */
export function useNotificationType(type: string): { isOn: boolean; isReady: boolean } {
    const { offTypes, isReady } = useNotificationPreferences()
    return { isOn: !offTypes.has(type), isReady }
}
