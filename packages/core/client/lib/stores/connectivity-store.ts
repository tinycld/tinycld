import { createReachabilityTracker } from '@tinycld/core/client/internal/lib/server-reachability'
import { create } from '@tinycld/core/client/lib/store'

export interface ConnectivityState {
    isOnline: boolean
    isServerReachable: boolean
    setOnline: (online: boolean) => void
    setServerReachable: (reachable: boolean) => void
}

export const useConnectivityStore = create<ConnectivityState>()(set => ({
    isOnline: true,
    isServerReachable: true,
    setOnline: online => set({ isOnline: online }),
    setServerReachable: reachable => set({ isServerReachable: reachable }),
}))

export const selectIsOffline = (s: ConnectivityState) => !s.isOnline || !s.isServerReachable

let tracker = createReachabilityTracker()

/**
 * Takes the result of a request to our server: its error, or null when the server answered. `signal` is the one of the
 * caller: a request that the caller cancelled says nothing about the server.
 */
export function recordServerResult(error: unknown, signal?: AbortSignal | null): void {
    const change = tracker.record(error, Date.now(), signal)
    if (change !== null) useConnectivityStore.getState().setServerReachable(change === 'up')
}

/** For a change of the server: the failures of the old one say nothing about the new one. */
export function resetServerReachable(): void {
    tracker = createReachabilityTracker()
    useConnectivityStore.getState().setServerReachable(true)
}
