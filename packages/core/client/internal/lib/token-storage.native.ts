import type { TokenStorage } from '@ferrobase/client/auth'
import { secureStorage } from '@ferrobase/client/auth/native'
import { getKeyValueStorage } from '@tinycld/core/client/internal/lib/key-value-storage'
import { log } from '@tinycld/core/client/lib/logger'
import { Platform } from 'react-native'
import { getAllGenericPasswordServices, resetGenericPassword } from 'react-native-keychain'

// iOS deletes the storage of the app with the app, but not the Keychain. So when this flag is absent, the tokens in the
// Keychain are of an earlier install, and who installs the app again must not be signed in.
const FLAG = 'tinycld_key_store_is_mine'
/** `ferrobase.refresh.<hash of the server>` is the item of one server. */
const TOKEN_SERVICE = 'ferrobase.refresh.'

function isFirstRun(): boolean {
    if (Platform.OS !== 'ios') return false
    try {
        return getKeyValueStorage().getItem(FLAG) === null
    } catch (error) {
        // Not known. A clear would sign the user out of each server for a failure that can go by itself.
        log.error('core.token-storage.first-run', error)
        return false
    }
}

function endFirstRun(): void {
    try {
        getKeyValueStorage().setItem(FLAG, '1')
    } catch (error) {
        log.error('core.token-storage.first-run', error)
    }
}

async function clearEarlierInstall(): Promise<void> {
    if (!isFirstRun()) return
    const services = await getAllGenericPasswordServices()
    const tokens = services.filter(service => service.startsWith(TOKEN_SERVICE))
    await Promise.all(tokens.map(service => resetGenericPassword({ service })))
    endFirstRun()
}

/** `store`, which nothing reads or writes before the tokens of an earlier install are gone. */
function afterFirstRun(store: TokenStorage): TokenStorage {
    let cleared: Promise<void> | null = null

    function ready(): Promise<void> {
        cleared ??= clearEarlierInstall().catch(error => {
            // A locked device. The session shows it and asks again.
            cleared = null
            throw error
        })
        return cleared
    }

    return {
        async get(key) {
            await ready()
            return store.get(key)
        },
        async set(key, value) {
            await ready()
            return store.set(key, value)
        },
    }
}

/**
 * The store of the refresh token: Keychain on iOS, Keystore on Android. Each server has its own item, which is readable
 * only on this device. Never put the token in `getKeyValueStorage()`: that is a plain file.
 */
export const tokenStorage = afterFirstRun(
    secureStorage({
        platform: Platform.OS,
        onWarning: message => log.warn('core.token-storage', message),
    })
)
