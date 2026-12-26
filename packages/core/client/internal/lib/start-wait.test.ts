// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ConnectionIndicatorState } from '@tinycld/core/client/internal/lib/connection-indicator'
import {
    START_WAIT_MS,
    useIsWaitOver,
    useStartWaitClock,
} from '@tinycld/core/client/internal/lib/start-wait'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const WAITING = { isReady: false, isError: false }
const setConnection = (state: ConnectionIndicatorState) =>
    useConnectionStateStore.setState({ state })
const startFrame = () => renderHook(useStartWaitClock)
const renderWait = (read = WAITING) => renderHook(() => useIsWaitOver(read)).result

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
    cleanup()
    setConnection('hidden')
    vi.useRealTimers()
})

it('waits for the read, and ends at the limit when no signal comes', () => {
    startFrame()
    const wait = renderWait()
    act(() => vi.advanceTimersByTime(START_WAIT_MS - 1))
    expect(wait.current).toBe(false)
    act(() => vi.advanceTimersByTime(1))
    expect(wait.current).toBe(true)
})

it.each([
    ['the read is ready', { isReady: true, isError: false }],
    ['the read failed', { isReady: false, isError: true }],
])('does not wait when %s', (_, read) => {
    startFrame()
    expect(renderWait(read).current).toBe(true)
})

it('does not render at the limit a part whose read is ready', () => {
    startFrame()
    let renders = 0
    renderHook(() => {
        renders += 1
        return useIsWaitOver({ isReady: true, isError: false })
    })
    const before = renders
    act(() => vi.advanceTimersByTime(START_WAIT_MS))
    expect(renders).toBe(before)
})

it.each([
    'offline',
    'reconnecting',
    'unreachable',
] as const)('ends with the connection problem "%s", and does not start again after it', state => {
    startFrame()
    const wait = renderWait()
    act(() => setConnection(state))
    expect(wait.current).toBe(true)
    act(() => setConnection('hidden'))
    expect(wait.current).toBe(true)
})

it('does not wait when the problem was there before the frame', () => {
    setConnection('offline')
    startFrame()
    expect(renderWait().current).toBe(true)
})

it('has one limit: a part that comes later does not wait again', () => {
    startFrame()
    act(() => vi.advanceTimersByTime(START_WAIT_MS))
    expect(renderWait().current).toBe(true)
})

it('starts again with the frame of the next user', () => {
    const frame = startFrame()
    act(() => vi.advanceTimersByTime(START_WAIT_MS))
    frame.unmount()
    startFrame()
    const wait = renderWait()
    expect(wait.current).toBe(false)
    act(() => vi.advanceTimersByTime(START_WAIT_MS))
    expect(wait.current).toBe(true)
})
