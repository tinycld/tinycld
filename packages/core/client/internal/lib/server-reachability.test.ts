import { FerrobaseError } from '@ferrobase/client'
import {
    createReachabilityTracker,
    isServerDownFailure,
    ROLLING_WINDOW_MS,
} from '@tinycld/core/client/internal/lib/server-reachability'
import { expect, test } from 'vitest'

const noNetwork = new TypeError('Failed to fetch')
const abort = new DOMException('The operation was aborted.', 'AbortError')
const aborted = AbortSignal.abort()
const refused = new FerrobaseError('rule_denied', 'no')

test('only a request with no answer means that the server is down', () => {
    expect(isServerDownFailure(noNetwork)).toBe(true)
    expect(isServerDownFailure(new FerrobaseError('offline', 'no network'))).toBe(true)
    expect(isServerDownFailure(refused)).toBe(false)
    expect(isServerDownFailure(abort, aborted)).toBe(false)
    expect(isServerDownFailure(undefined)).toBe(false)
    // The time limit of Ferrobase: the caller gave no signal, or did not abort it
    expect(isServerDownFailure(abort)).toBe(true)
    expect(isServerDownFailure(abort, new AbortController().signal)).toBe(true)
})

test('the second failure in the window is `down`, one alone is not', () => {
    const tracker = createReachabilityTracker()
    expect(tracker.record(noNetwork, 60_000)).toBeNull()
    expect(tracker.record(noNetwork, 60_100)).toBe('down')
})

test('two failures that are far apart are two single failures', () => {
    const tracker = createReachabilityTracker()
    tracker.record(noNetwork, 60_000)
    expect(tracker.record(noNetwork, 60_001 + ROLLING_WINDOW_MS)).toBeNull()
})

test('an answer ends the row of failures, and is `up` only after one', () => {
    const tracker = createReachabilityTracker()
    expect(tracker.record(null, 59_000)).toBeNull()
    tracker.record(noNetwork, 60_000)
    expect(tracker.record(null, 60_100)).toBe('up')
    expect(tracker.record(null, 60_200)).toBeNull()
    expect(tracker.record(noNetwork, 60_300)).toBeNull()
})

test('an abort or a refusal does not count, and does not end the row', () => {
    const tracker = createReachabilityTracker()
    expect(tracker.record(noNetwork, 60_000)).toBeNull()
    expect(tracker.record(abort, 60_100, aborted)).toBeNull()
    expect(tracker.record(refused, 60_200)).toBeNull()
    expect(tracker.record(noNetwork, 60_300)).toBe('down')
})
