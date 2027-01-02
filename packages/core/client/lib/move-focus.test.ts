// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import { useFrontLayer } from '@tinycld/core/client/ui/overlay/front-layer'
import type { HostInstance } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
    Platform: { OS: 'web' },
    AccessibilityInfo: { sendAccessibilityEvent: vi.fn() },
}))

vi.mock('react-native', () => native)

const send = native.AccessibilityInfo.sendAccessibilityEvent

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] })
    send.mockClear()
})

afterEach(() => {
    vi.useRealTimers()
})

function target() {
    const focus = vi.fn()
    const node = { focus, isConnected: true }
    return { focus, node, el: node as unknown as HostInstance }
}

describe('moveFocus', () => {
    it('gives DOM focus on web', () => {
        native.Platform.OS = 'web'
        const { focus, el } = target()
        moveFocus(el)
        expect(focus).toHaveBeenCalledOnce()
        expect(send).not.toHaveBeenCalled()
    })

    it.each(['ios', 'android'])('moves the screen reader cursor on %s', os => {
        native.Platform.OS = os
        const { focus, el } = target()
        moveFocus(el)
        vi.advanceTimersToNextFrame()
        expect(send).toHaveBeenCalledWith(el, 'focus')
        expect(focus).not.toHaveBeenCalled()
    })

    it('leaves the cursor in a layer that opened before the frame', () => {
        native.Platform.OS = 'android'
        moveFocus(target().el)
        const layer = renderHook(() => useFrontLayer(true, 'root'))
        vi.advanceTimersToNextFrame()
        expect(send).not.toHaveBeenCalled()
        layer.unmount()
    })

    it('moves the cursor when the front layer only goes before the frame', () => {
        native.Platform.OS = 'android'
        const layer = renderHook(() => useFrontLayer(true, 'root'))
        const { el } = target()
        moveFocus(el)
        layer.unmount()
        vi.advanceTimersToNextFrame()
        expect(send).toHaveBeenCalledWith(el, 'focus')
    })

    // React Native logs an error for an event to a view that is gone, as after a change of page with a sign-out
    it.each([
        'ios',
        'android',
    ])('sends no event to a target that left before the frame on %s', os => {
        native.Platform.OS = os
        const { node, el } = target()
        moveFocus(el)
        node.isConnected = false
        vi.advanceTimersToNextFrame()
        expect(send).not.toHaveBeenCalled()
    })

    // The view of a new target is not there yet: React Native mounts it at the end of this task
    it.each(['ios', 'android'])('sends the event only in a later frame on %s', os => {
        native.Platform.OS = os
        moveFocus(target().el)
        expect(send).not.toHaveBeenCalled()
    })
})
