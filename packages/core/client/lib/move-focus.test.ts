import { moveFocus } from '@tinycld/core/client/lib/move-focus'
import type { HostInstance } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
    Platform: { OS: 'web' },
    AccessibilityInfo: { sendAccessibilityEvent: vi.fn() },
}))

vi.mock('react-native', () => native)

const send = native.AccessibilityInfo.sendAccessibilityEvent

beforeEach(() => {
    send.mockClear()
})

function target() {
    const focus = vi.fn()
    return { focus, el: { focus } as unknown as HostInstance }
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
        expect(send).toHaveBeenCalledWith(el, 'focus')
        expect(focus).not.toHaveBeenCalled()
    })
})
