import { hostOf } from '@tinycld/core/client/internal/lib/server-origin'
import {
    getResolvedAddress,
    subscribeResolvedAddress,
} from '@tinycld/core/client/lib/server-address'
import { useSyncExternalStore } from 'react'

/** The origin of the current server. Null on native before the user chose one. */
export const useServerAddress = (): string | null =>
    useSyncExternalStore(subscribeResolvedAddress, getResolvedAddress, getResolvedAddress)

/**
 * Host and port of the current server, for a text. Each form that takes a password shows it: a native app has no address
 * bar that names the server.
 */
export const useServerHost = (): string => hostOf(useServerAddress() ?? '')
