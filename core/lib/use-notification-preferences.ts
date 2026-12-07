import { useUserPreference } from '@tinycld/core/lib/use-user-preference'

// Each key is a notification TYPE string, matching the `Type` the server sends
// in NotifyParams — server/notify/notify.go looks the type up in this map by
// name and skips the send when it is false. A type missing from the stored
// preferences is NOT muted (the server defaults to sending).
//
// No type is listed here. Core's own types are in Settings → Notifications'
// General group; a package declares its types in its manifest
// (`notificationTypes`). Every switch stores its value under its type in this
// one preference object. A package keeps any further setting of a type (a
// `notificationTypes[].settings` component) in a preference of its own.
export type NotificationPreferences = Record<string, boolean>

// Empty: a missing type is on (isNotificationTypeEnabled), so there is
// nothing to seed.
const DEFAULT_PREFS: NotificationPreferences = {}

export function useNotificationPreferences() {
    const [prefs, setPrefs] = useUserPreference('notifications', 'preferences', DEFAULT_PREFS)

    const setTypeEnabled = (type: string, enabled: boolean) => {
        setPrefs({ ...prefs, [type]: enabled })
    }

    return {
        prefs,
        setPrefs,
        setTypeEnabled,
    }
}
