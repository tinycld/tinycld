import { getResolvedAddress, subscribeResolvedAddress } from '@tinycld/core/lib/server-address'
import { useSyncExternalStore } from 'react'

/** The origin of the current server. Null on native before the user chose one. */
export const useServerAddress = (): string | null =>
    useSyncExternalStore(subscribeResolvedAddress, getResolvedAddress, getResolvedAddress)
