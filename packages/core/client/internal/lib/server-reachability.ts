import { FerrobaseError } from '@ferrobase/client'

// Decides when failed requests mean that the server cannot be reached. One failure is not sufficient: a short loss of
// the network must not block each save.

/** So many failures in a row, each close to the last one, mean that the server is down. */
export const FAILURE_THRESHOLD = 2

/** A failure that is older than this does not count. */
export const ROLLING_WINDOW_MS = 5_000

/**
 * True for a request that left the device and got no answer. An error of the server is an answer. An abort is the choice
 * of the caller when its own `signal` is aborted. Without that it is the time limit of Ferrobase, whose error looks the
 * same.
 */
export function isServerDownFailure(error: unknown, signal?: AbortSignal | null): boolean {
    if (error instanceof FerrobaseError) return error.code === 'offline'
    if (!(error instanceof Error)) return false
    return error.name !== 'AbortError' || signal?.aborted !== true
}

export interface ReachabilityTracker {
    /**
     * Takes the result of a request: its error, or null when the server answered. `down` when the failures reach the
     * limit, `up` at the first answer after a failure, and null when nothing changed. `signal` is the one that the caller
     * gave to the request, if any.
     */
    record(error: unknown, now: number, signal?: AbortSignal | null): 'up' | 'down' | null
}

export function createReachabilityTracker(): ReachabilityTracker {
    let failures = 0
    let lastFailureAt = 0

    return {
        record(error, now, signal) {
            if (error === null) {
                const wasFailing = failures > 0
                failures = 0
                return wasFailing ? 'up' : null
            }
            if (!isServerDownFailure(error, signal)) return null
            if (now - lastFailureAt > ROLLING_WINDOW_MS) failures = 0
            failures += 1
            lastFailureAt = now
            return failures >= FAILURE_THRESHOLD ? 'down' : null
        },
    }
}
