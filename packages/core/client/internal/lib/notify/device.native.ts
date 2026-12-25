import { createDeviceNotifications } from '@tinycld/core/client/internal/lib/notify/device-notifications'
import { deviceOptionsOf } from '@tinycld/core/client/internal/lib/notify/device-options'
import { onAppFront } from '@tinycld/core/client/internal/lib/on-app-front'
import { One } from 'one'
import { Platform } from 'react-native'

declare const __DEV__: boolean

/** The notifications of this phone. The first import starts them. */
export const device = createDeviceNotifications({
    notifications: One.Notifications,
    ...deviceOptionsOf(Platform.OS, __DEV__),
    onFront: onAppFront,
})
