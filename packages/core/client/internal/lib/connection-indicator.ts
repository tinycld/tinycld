// The state of the connection notice, with no clock and no network of its own (`connection-monitor.ts` has those).

/**
 * - `offline`: the device has no network.
 * - `reconnecting`: the connection for live changes is lost and starts again.
 * - `unreachable`: the server does not answer, or the connection was lost for so long that the user needs options.
 */
export type ConnectionIndicatorState = 'offline' | 'reconnecting' | 'unreachable' | 'hidden'

export interface ConnectionSignals {
    isOnline: boolean
    /** False when the health check, or requests of the app, found that the server does not answer. */
    isServerReachable: boolean
    /** The connection for live changes is open. */
    isConnected: boolean
}

/** How long a problem must last before the notice shows it, so that a short loss shows nothing. */
export const CONNECTION_INDICATOR_DELAY_MS = 1_500

/** How long the connection must be lost before the notice offers options. */
export const CONNECTION_ESCALATE_AFTER_MS = 20_000

export interface ConnectionTracker {
    /** What the notice shows at `now`. Call it regularly, and at each change of a signal. */
    update(signals: ConnectionSignals, now: number): ConnectionIndicatorState
}

export function createConnectionTracker(): ConnectionTracker {
    let problemSince: number | null = null
    let lostSince: number | null = null

    function problemAt(signals: ConnectionSignals, now: number): ConnectionIndicatorState {
        // Without a network no other server helps, so the notice offers nothing. The time counts from its return.
        if (!signals.isOnline) {
            lostSince = null
            return 'offline'
        }
        if (signals.isConnected) lostSince = null
        else lostSince ??= now
        if (!signals.isServerReachable) return 'unreachable'
        if (lostSince === null) return 'hidden'
        return now - lostSince >= CONNECTION_ESCALATE_AFTER_MS ? 'unreachable' : 'reconnecting'
    }

    return {
        update(signals, now) {
            const problem = problemAt(signals, now)
            if (problem === 'hidden') {
                problemSince = null
                return 'hidden'
            }
            problemSince ??= now
            return now - problemSince >= CONNECTION_INDICATOR_DELAY_MS ? problem : 'hidden'
        },
    }
}

/** The text of the notice. `serverHost` is null on web, where the address bar names the server. */
export function noticeLabel(state: ConnectionIndicatorState, serverHost: string | null): string {
    if (state === 'offline') return 'Offline — waiting for a connection'
    if (state === 'reconnecting') return 'Reconnecting…'
    if (state === 'unreachable') return `Can't reach ${serverHost ?? 'the server'}. Tap for options`
    return ''
}
