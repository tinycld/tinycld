import type { ConnectionStatus } from '@ferrobase/client'
import { createConnectionTracker } from '@tinycld/core/lib/connection-indicator'
import { useConnectionStateStore } from '@tinycld/core/lib/stores/connection-state-store'
import {
    recordServerResult,
    useConnectivityStore,
} from '@tinycld/core/lib/stores/connectivity-store'

export const MONITOR_TICK_MS = 500
export const PROBE_INTERVAL_MS = 3_000
/** One failed check can be a short loss of the network. */
const DOWN_AFTER_FAILURES = 2

interface MonitorOptions {
    /** The status of the connection for live changes. It has no event for a loss, so the monitor asks for it. */
    status: () => ConnectionStatus
    /** The health check: it resolves when the server answers. */
    probe: () => Promise<void>
}

/** The server answered a health check. */
export function recordServerAnswer(): void {
    recordServerResult(null)
    useConnectivityStore.getState().setServerReachable(true)
}

/**
 * Watches the connection of the signed-in user, for the connection notice and for the buttons that need the server.
 *
 * While the connection is lost or the server is called down, it asks the server itself. Without that, a loss of the
 * connection alone tells the app nothing: a write waits up to 60 seconds for the connection, and no request fails.
 */
export function startConnectionMonitor({ status, probe }: MonitorOptions): () => void {
    const tracker = createConnectionTracker()
    let isStopped = false
    let isProbing = false
    let lastProbeAt = Number.NEGATIVE_INFINITY
    let failures = 0

    async function check(): Promise<void> {
        isProbing = true
        lastProbeAt = Date.now()
        const isAnswered = await probe().then(
            () => true,
            () => false
        )
        isProbing = false
        if (isStopped) return
        failures = isAnswered ? 0 : failures + 1
        if (isAnswered) recordServerAnswer()
        else if (failures >= DOWN_AFTER_FAILURES) {
            useConnectivityStore.getState().setServerReachable(false)
        }
    }

    function update(): void {
        if (isStopped) return
        const { isOnline, isServerReachable } = useConnectivityStore.getState()
        const connection = status()
        // `closed` is also the status between two tries. `stale` means that the server answered: it has another version.
        const isConnected = connection === 'open' || connection === 'stale'
        const now = Date.now()
        const state = tracker.update({ isOnline, isServerReachable, isConnected }, now)
        if (state !== useConnectionStateStore.getState().state) {
            useConnectionStateStore.setState({ state })
        }
        if (isConnected && isServerReachable) failures = 0
        else if (isOnline && !isProbing && now - lastProbeAt >= PROBE_INTERVAL_MS) void check()
    }

    const timer = setInterval(update, MONITOR_TICK_MS)
    const stopFollowing = useConnectivityStore.subscribe(update)
    return () => {
        isStopped = true
        clearInterval(timer)
        stopFollowing()
        useConnectionStateStore.setState({ state: 'hidden', isOptionsOpen: false })
    }
}
