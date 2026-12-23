// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import {
    isLandingSettled,
    LANDING_WAIT_MS,
    type LandingSignals,
} from '@tinycld/core/client/internal/lib/landing-wait'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const WAITING: LandingSignals = {
    appCount: 2,
    isOrderReady: false,
    isOrderError: false,
    connection: 'hidden',
    isLate: false,
}

describe('isLandingSettled', () => {
    it('waits for the saved order when there are two or more apps', () => {
        expect(isLandingSettled(WAITING)).toBe(false)
    })

    it.each<[string, Partial<LandingSignals>]>([
        ['with one app, which has no order', { appCount: 1 }],
        ['with no app', { appCount: 0 }],
        ['when the order is ready', { isOrderReady: true }],
        ['after a read error', { isOrderError: true }],
        ['when the device is offline', { connection: 'offline' }],
        ['when the connection is lost', { connection: 'reconnecting' }],
        ['when the server does not answer', { connection: 'unreachable' }],
        ['after the time limit', { isLate: true }],
    ])('ends the wait %s', (_, change) => {
        expect(isLandingSettled({ ...WAITING, ...change })).toBe(true)
    })
})

describe('the time limit', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => {
        cleanup()
        vi.useRealTimers()
    })

    it('ends a wait that no signal ends', () => {
        const { result } = renderHook(() =>
            isLandingSettled({ ...WAITING, isLate: useIsAfter(LANDING_WAIT_MS) })
        )
        act(() => vi.advanceTimersByTime(1_999))
        expect(result.current).toBe(false)
        act(() => vi.advanceTimersByTime(1))
        expect(result.current).toBe(true)
    })
})
