import { secureStorage } from '@ferrobase/client/auth/native'
import { log } from '@tinycld/core/lib/logger'

/**
 * The store of the refresh token: Keychain on iOS, Keystore on Android. Each server has its own item, which is readable
 * only on this device. Never put the token in `getKeyValueStorage()`: that is a plain file.
 */
export const tokenStorage = secureStorage({
    onWarning: message => log.warn('core.token-storage', message),
})
