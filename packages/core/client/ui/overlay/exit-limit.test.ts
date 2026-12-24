// @vitest-environment happy-dom
//
// `overlay-exit.spec.ts` has the real exit. These are the orders of the time limit and the end event.
import { act, renderHook } from '@testing-library/react'
import { useExitLimit } from '@tinycld/core/client/ui/overlay/exit-limit'
import type { ViewInstance } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
})

/** A layer that goes: React takes its element away, and Reanimated plays the exit on a copy. */
function closeLayer() {
    const { result } = renderHook(() => useExitLimit(200))
    const element = document.createElement('div')
    act(() => result.current(element as unknown as ViewInstance))
    const copy = document.createElement('div')
    const onEnd = vi.fn(() => copy.remove())
    copy.onanimationend = onEnd
    document.body.append(copy)
    Object.assign(element, { dummyClone: copy })
    act(() => result.current(null))
    return { element, copy, onEnd }
}

test('the copy stays for the exit, goes at the limit, and a late end does nothing', () => {
    const { copy, onEnd } = closeLayer()
    vi.advanceTimersByTime(200)
    expect(copy.isConnected).toBe(true)
    vi.advanceTimersByTime(200)
    expect(copy.isConnected).toBe(false)
    copy.dispatchEvent(new Event('animationend'))
    expect(onEnd).not.toHaveBeenCalled()
})

test('after an end in time, the limit does nothing', () => {
    const { element, copy, onEnd } = closeLayer()
    copy.dispatchEvent(new Event('animationend'))
    // Reanimated does this at the end
    Object.assign(element, { dummyClone: undefined })
    const remove = vi.spyOn(copy, 'remove')
    vi.advanceTimersByTime(1_000)
    expect(onEnd).toHaveBeenCalledOnce()
    expect(remove).not.toHaveBeenCalled()
})
