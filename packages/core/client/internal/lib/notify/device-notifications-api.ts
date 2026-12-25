import type { One } from 'one'

/**
 * The part of `One.Notifications` that the app uses. The modules that need it get it as an argument: on the web, One
 * answers each call with "denied" or an error, so a web file must not call it.
 */
export type DeviceNotificationsApi = Pick<
    (typeof One)['Notifications'],
    | 'acknowledgeResponse'
    | 'addPushTokenListener'
    | 'addResponseReceivedListener'
    | 'cancelScheduled'
    | 'dismiss'
    | 'dismissAll'
    | 'getAllScheduled'
    | 'getDevicePushToken'
    | 'getPendingResponses'
    | 'getPermissions'
    | 'getPresented'
    | 'requestPermissions'
    | 'schedule'
    | 'setChannel'
    | 'setHandler'
>

/** The one channel of Android. The user sees its name in the settings of the phone. */
export const CHANNEL = 'default'
