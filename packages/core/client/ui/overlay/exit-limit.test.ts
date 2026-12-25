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
    // The one of happy-dom does not follow the clock of the test
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
        const controller = new AbortController()
        setTimeout(() => controller.abort(), ms)
        return controller.signal
    })
})

afterEach(() => {
    vi.restoreAllMocks()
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

test('the copy takes no press from its start, and the layer itself can', () => {
    const { element, copy, close } = openLayer()
    close()
    expect(copy.hasAttribute('inert')).toBe(true)
    expect(element.hasAttribute('inert')).toBe(false)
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

test('an exit that is over waits for its end event, which the browser sends in the next frame', () => {
    const { copy, animation, onEnd, close } = openLayer()
    close()
    // The end comes just before the first look of the limit, and the event just after it
    animation.playState = 'finished'
    vi.advanceTimersByTime(1.5 * DURATION)
    expect(onEnd).not.toHaveBeenCalled()
    const end = new Event('animationend')
    copy.dispatchEvent(end)
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(end)
    vi.advanceTimersByTime(10 * DURATION)
    expect(onEnd).toHaveBeenCalledOnce()
})

// A test can end while a drawer slides out, and then its page has no `AnimationEvent` for the limit
test('the limit ends with the page', async () => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    const afterTheLimit = () => new Promise(resolve => setTimeout(resolve, 3 * DURATION))
    const before = openLayer()
    before.close()
    before.animation.playState = 'finished'
    await afterTheLimit()
    expect(before.onEnd).toHaveBeenCalledOnce()

    const { animation, onEnd, close } = openLayer()
    close()
    animation.playState = 'finished'
    // What Vitest does at the end of a file
    const { happyDOM } = window as unknown as { happyDOM: { abort: () => Promise<void> } }
    await happyDOM.abort()
    await afterTheLimit()
    expect(onEnd).not.toHaveBeenCalled()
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
