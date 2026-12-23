import type { ConnectionIndicatorState } from '@tinycld/core/client/internal/lib/connection-indicator'

/**
 * How long the start of the app waits for the saved order. The connection for the records can stay shut while the server
 * answers all else, and then no signal comes for a long time.
 */
export const LANDING_WAIT_MS = 2_000

export interface LandingSignals {
    appCount: number
    isOrderReady: boolean
    isOrderError: boolean
    connection: ConnectionIndicatorState
    /** `LANDING_WAIT_MS` are over. */
    isLate: boolean
}

/** True when the app can open its first package: the saved order is there, or a longer wait has no use. */
export const isLandingSettled = (signals: LandingSignals): boolean =>
    signals.appCount < 2 ||
    signals.isOrderReady ||
    signals.isOrderError ||
    signals.connection !== 'hidden' ||
    signals.isLate
