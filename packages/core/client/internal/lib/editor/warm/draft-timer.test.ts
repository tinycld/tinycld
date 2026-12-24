import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createDraftTimer } from './draft-timer'

beforeEach(() => {
    vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

test('writes 1 s after the last change', () => {
    const write = vi.fn()
    const timer = createDraftTimer(write)
    timer.change()
    vi.advanceTimersByTime(900)
    timer.change()
    vi.advanceTimersByTime(999)
    expect(write).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(write).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(10_000)
    expect(write).toHaveBeenCalledOnce()
})

test('writes at most 5 s after the first change that is not stored', () => {
    const write = vi.fn()
    const timer = createDraftTimer(write)
    for (let time = 0; time < 12_000; time += 100) {
        timer.change()
        vi.advanceTimersByTime(100)
    }
    expect(write).toHaveBeenCalledTimes(2)
})

test('writes at once only what waits', () => {
    const write = vi.fn()
    const timer = createDraftTimer(write)
    timer.flush()
    expect(write).not.toHaveBeenCalled()
    timer.change()
    timer.flush()
    expect(write).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(10_000)
    expect(write).toHaveBeenCalledOnce()
})

test('a write that failed still waits', () => {
    const write = vi.fn(() => true).mockReturnValueOnce(false)
    const timer = createDraftTimer(write)
    timer.change()
    timer.flush()
    timer.flush()
    timer.flush()
    expect(write).toHaveBeenCalledTimes(2)
})

test('writes nothing after a stop', () => {
    const write = vi.fn()
    const timer = createDraftTimer(write)
    timer.change()
    timer.stop()
    timer.flush()
    vi.advanceTimersByTime(10_000)
    expect(write).not.toHaveBeenCalled()
})
