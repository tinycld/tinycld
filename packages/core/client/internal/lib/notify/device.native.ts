import { createDeviceNotifications } from '@tinycld/core/client/internal/lib/notify/device-notifications'
import { onAppFront } from '@tinycld/core/client/internal/lib/on-app-front'
import { getCoreConfigOptional } from '@tinycld/core/client/lib/core-config'
import { One } from 'one'
import { Platform } from 'react-native'

declare const __DEV__: boolean

/** The notifications of this phone. The first import starts them. */
export const device = createDeviceNotifications({
    notifications: One.Notifications,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    // Android has only one push service
    environment:
        Platform.OS !== 'ios'
            ? 'production'
            : (getCoreConfigOptional()?.apsEnvironment ?? (__DEV__ ? 'sandbox' : 'production')),
    onFront: onAppFront,
})
