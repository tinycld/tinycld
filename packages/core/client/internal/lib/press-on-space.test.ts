// @vitest-environment happy-dom
import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { expect, it, vi } from 'vitest'

type KeyDownEvent = Parameters<typeof pressOnSpace>[0]

function pressKey(nativeEvent: { key: string; repeat?: boolean }) {
    const preventDefault = vi.fn()
    const press = vi.fn()
    const event = { nativeEvent, preventDefault, defaultPrevented: false }
    pressOnSpace(event as unknown as KeyDownEvent, press)
    const whileDown = press.mock.calls.length
    document.dispatchEvent(new KeyboardEvent('keyup', { key: nativeEvent.key }))
    return {
        whileDown,
        presses: press.mock.calls.length,
        isScrollStopped: preventDefault.mock.calls.length > 0,
    }
}

it('presses when Space comes up, and on no other key', () => {
    expect(pressKey({ key: ' ' })).toEqual({ whileDown: 0, presses: 1, isScrollStopped: true })
    expect(pressKey({ key: 'a' })).toEqual({ whileDown: 0, presses: 0, isScrollStopped: false })
})

it('starts no press with a key that is held already, and the page does not scroll', () => {
    const held = { key: ' ', repeat: true }
    expect(pressKey(held)).toEqual({ whileDown: 0, presses: 0, isScrollStopped: true })
})
