// @vitest-environment happy-dom
//
// `overlay-exit.spec.ts` has the real exit. These are the orders of the time limit and the end event.
import { act, renderHook } from '@testing-library/react'
import { useExitLimit } from '@tinycld/core/client/ui/overlay/exit-limit'
import type { ViewInstance } from 'react-native'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const DURATION = 200

beforeEach(() => {
    vi.useFakeTimers()
})

afterEach(() => {
    vi.useRealTimers()
    document.body.replaceChildren()
})

/** A layer on the screen. `close` does what React and Reanimated do: the exit plays on a copy, which has the children. */
function openLayer() {
    const { result } = renderHook(() => useExitLimit(DURATION))
    const element = document.createElement('div')
    const child = document.createElement('p')
    element.append(child)
    const copy = document.createElement('div')
    const animation = { playState: 'running' }
    Object.assign(copy, { getAnimations: () => [animation] })
    const onEnd = vi.fn(() => {
        element.append(child)
        copy.remove()
        Object.assign(element, { dummyClone: undefined })
    })
    copy.onanimationend = onEnd
    const setRef = (next: HTMLElement | null) =>
        act(() => result.current(next as unknown as ViewInstance | null))
    setRef(element)
    const close = () => {
        copy.append(child)
        document.body.append(copy)
        Object.assign(element, { dummyClone: copy })
        setRef(null)
    }
    return { element, child, copy, animation, onEnd, setRef, close }
}

test('the copy goes when only the end event is missing, and a late event does nothing', () => {
    const { element, child, copy, animation, onEnd, close } = openLayer()
    close()
    vi.advanceTimersByTime(DURATION)
    expect(copy.isConnected).toBe(true)
    animation.playState = 'finished'
    vi.advanceTimersByTime(DURATION)
    expect(copy.isConnected).toBe(false)
    // React can show the same element again, after a Suspense above it
    expect(child.parentNode).toBe(element)
    copy.dispatchEvent(new Event('animationend'))
    expect(onEnd).toHaveBeenCalledOnce()
})

test('an exit that starts late on a slow machine is not cut, up to five times its length', () => {
    const { copy, close } = openLayer()
    close()
    vi.advanceTimersByTime(4 * DURATION)
    expect(copy.isConnected).toBe(true)
    vi.advanceTimersByTime(DURATION)
    expect(copy.isConnected).toBe(false)
})

test('after an end in time, the limit does nothing', () => {
    const { copy, onEnd, close } = openLayer()
    close()
    copy.dispatchEvent(new Event('animationend'))
    vi.advanceTimersByTime(10 * DURATION)
    expect(onEnd).toHaveBeenCalledOnce()
})

// StrictMode takes the ref away and gives it back one time at the mount
test('an element that comes back has no old limit', () => {
    const { element, copy, animation, setRef, close } = openLayer()
    setRef(null)
    setRef(element)
    vi.advanceTimersByTime(DURATION)
    close()
    animation.playState = 'finished'
    vi.advanceTimersByTime(DURATION)
    expect(copy.isConnected).toBe(true)
    vi.advanceTimersByTime(DURATION)
    expect(copy.isConnected).toBe(false)
})
