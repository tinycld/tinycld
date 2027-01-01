import type { ConnectionStatus } from '@ferrobase/client'
import { createConnectionTracker } from '@tinycld/core/client/internal/lib/connection-indicator'
import { createGrowingPause, FIRST_PAUSE_MS } from '@tinycld/core/client/internal/lib/growing-pause'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import {
    recordServerResult,
    useConnectivityStore,
} from '@tinycld/core/client/lib/stores/connectivity-store'

export const MONITOR_TICK_MS = 500
/** One failed check can be a short loss of the network. */
const DOWN_AFTER_FAILURES = 2
/** The least time between two ends of a wait of the client, also for the retries of a start. */
export const SERVER_BACK_GAP_MS = 60_000

interface MonitorOptions {
    /** The status of the connection for live changes. It has no event for a loss, so the monitor asks for it. */
    status: () => ConnectionStatus
    /** The health check: it resolves when the server answers. */
    probe: () => Promise<void>
    /** False while the app is in the background. It then asks nothing. */
    isActive: () => boolean
    /**
     * A health check got an answer after one that failed. At most one time in a minute: the caller ends the waits of
     * the client, and each lost answer of a renewal uses one of the few that the server permits.
     */
    onServerBack: () => void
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
export function startConnectionMonitor({
    status,
    probe,
    isActive,
    onServerBack,
}: MonitorOptions): () => void {
    const tracker = createConnectionTracker()
    let isStopped = false
    let isProbing = false
    let lastProbeAt = Number.NEGATIVE_INFINITY
    let failures = 0
    let lastBackAt = Number.NEGATIVE_INFINITY
    const pauses = createGrowingPause()
    let pause = FIRST_PAUSE_MS
    let couldAsk = true
    let wasConnected = false

    /** Something changed that can bring the server back, so a long pause has no use now. */
    function shortenPause(): void {
        pauses.reset()
        pause = FIRST_PAUSE_MS
    }

    async function check(): Promise<void> {
        isProbing = true
        lastProbeAt = Date.now()
        const isAnswered = await probe().then(
            () => true,
            () => false
        )
        isProbing = false
        if (isStopped) return
        if (isAnswered) {
            // Only a check that failed tells that the server was away. A down mark can be of a request that the client
            // refused by itself, in its wait after failed renewals
            const isBack = failures > 0 && Date.now() - lastBackAt >= SERVER_BACK_GAP_MS
            failures = 0
            shortenPause()
            recordServerAnswer()
            if (isBack) {
                lastBackAt = Date.now()
                onServerBack()
            }
            return
        }
        failures += 1
        pause = pauses.take()
        if (failures >= DOWN_AFTER_FAILURES) {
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
        const isStale = connection === 'stale'
        const shown = useConnectionStateStore.getState()
        if (state !== shown.state || isStale !== shown.isStale) {
            useConnectionStateStore.setState({ state, isStale })
        }
        if (isConnected && !shown.hasConnected) {
            useConnectionStateStore.setState({ hasConnected: true })
        }

        const canAsk = isOnline && isActive()
        if ((canAsk && !couldAsk) || (isConnected && !wasConnected)) shortenPause()
        couldAsk = canAsk
        wasConnected = isConnected
        if (isConnected && isServerReachable) {
            failures = 0
            shortenPause()
        } else if (canAsk && !isProbing && now - lastProbeAt >= pause) void check()
    }

    const timer = setInterval(update, MONITOR_TICK_MS)
    const stopFollowing = useConnectivityStore.subscribe(update)
    return () => {
        isStopped = true
        clearInterval(timer)
        stopFollowing()
        useConnectionStateStore.setState({
            state: 'hidden',
            hasConnected: false,
            isStale: false,
            isOptionsOpen: false,
        })
    }
}
