import {
    CHANNEL,
    type DeviceNotificationsApi,
} from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import { create } from '@tinycld/core/client/lib/store'

/**
 * `ask`: the user did not decide yet, and a press can open the dialog of the system. `blocked`: only the settings of the
 * phone can change it. `unknown`: the app did not look yet.
 */
export type PermissionState = 'unknown' | 'ask' | 'on' | 'blocked'

type Notifications = Pick<
    DeviceNotificationsApi,
    'getPermissions' | 'requestPermissions' | 'setChannel'
>

/** If this phone shows the notifications of the app. */
export function createDevicePermission(notifications: Notifications) {
    const useStore = create<{ state: PermissionState }>()(() => ({ state: 'unknown' }))
    let asking: Promise<boolean> | null = null

    /** Reads it again: the user can change it in the settings of the phone at any time. */
    async function refresh(): Promise<PermissionState> {
        const { status, granted, canAskAgain } = await notifications.getPermissions()
        const canAsk = status === 'undetermined' && canAskAgain
        const notGranted = canAsk ? 'ask' : 'blocked'
        const state = granted ? 'on' : notGranted
        useStore.setState({ state })
        return state
    }

    async function askNow(): Promise<boolean> {
        const state = await refresh()
        if (state !== 'ask') return state === 'on'
        // Android shows no dialog for an app with no channel. No badge: nothing sets a number on the icon.
        await notifications.setChannel(CHANNEL, { name: 'Notifications', importance: 'high' })
        await notifications.requestPermissions({ ios: { allowBadge: false } })
        return (await refresh()) === 'on'
    }

    /**
     * Opens the dialog of the system, if the user did not decide yet. Android would open it one more time after a
     * refusal, but a refusal is final here.
     */
    function ask(): Promise<boolean> {
        asking ??= askNow().finally(() => {
            asking = null
        })
        return asking
    }

    return { useStore, refresh, ask }
}

export type DevicePermission = ReturnType<typeof createDevicePermission>
