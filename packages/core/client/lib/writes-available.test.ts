import {
    selectIsOffline,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'
import { writesAvailability } from '@tinycld/core/client/lib/writes-available'
import { expect, test } from 'vitest'

const OFFLINE = "You're offline — changes can't be saved right now"
const UNREACHABLE = "Can't reach the server — changes can't be saved right now"

test('writes need the network and the server, and the network is named first', () => {
    const cases = [
        [true, true, { available: true, reason: '' }],
        [false, false, { available: false, reason: OFFLINE }],
        [false, true, { available: false, reason: OFFLINE }],
        [true, false, { available: false, reason: UNREACHABLE }],
    ] as const
    for (const [isOnline, isServerReachable, expected] of cases) {
        expect(writesAvailability({ isOnline, isServerReachable })).toEqual(expected)
    }
})

test('the store starts online, and each of the two signals makes it offline', () => {
    const store = useConnectivityStore.getState()
    const isOffline = () => selectIsOffline(useConnectivityStore.getState())
    expect(isOffline()).toBe(false)
    store.setOnline(false)
    expect(isOffline()).toBe(true)
    store.setServerReachable(false)
    store.setOnline(true)
    expect(isOffline()).toBe(true)
    store.setServerReachable(true)
    expect(isOffline()).toBe(false)
})
