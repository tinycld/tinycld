import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { expect, it, vi } from 'vitest'

type KeyDownEvent = Parameters<typeof pressOnSpace>[0]

function pressKey(nativeEvent: { key: string; repeat?: boolean }) {
    const preventDefault = vi.fn()
    const press = vi.fn()
    const event = { nativeEvent, preventDefault, defaultPrevented: false }
    pressOnSpace(event as unknown as KeyDownEvent, press)
    return {
        presses: press.mock.calls.length,
        isScrollStopped: preventDefault.mock.calls.length > 0,
    }
}

it('presses on Space, and on no other key', () => {
    expect(pressKey({ key: ' ' })).toEqual({ presses: 1, isScrollStopped: true })
    expect(pressKey({ key: 'a' })).toEqual({ presses: 0, isScrollStopped: false })
})

it('presses one time while the user holds Space, and the page does not scroll', () => {
    expect(pressKey({ key: ' ', repeat: true })).toEqual({ presses: 0, isScrollStopped: true })
})
