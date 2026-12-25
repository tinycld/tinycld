// @vitest-environment happy-dom
import { pressOnSpace } from '@tinycld/core/client/internal/lib/press-on-space'
import { expect, it, vi } from 'vitest'

type KeyDownEvent = Parameters<typeof pressOnSpace>[0]

/** Presses the key on an element with these attributes. */
function pressKey(nativeEvent: { key: string; repeat?: boolean }, attributes = {}) {
    const element = document.createElement('div')
    for (const [name, value] of Object.entries({ tabindex: '0', ...attributes }))
        element.setAttribute(name, String(value))
    document.body.replaceChildren(element)
    element.focus()
    const press = vi.fn()
    element.addEventListener('click', press)

    const preventDefault = vi.fn()
    const event = { nativeEvent, preventDefault, defaultPrevented: false }
    pressOnSpace(event as unknown as KeyDownEvent)
    const whileDown = press.mock.calls.length
    element.dispatchEvent(new KeyboardEvent('keyup', { key: nativeEvent.key, bubbles: true }))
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

it('does not press a chosen radio or a disabled control, but a checked checkbox', () => {
    const presses = (attributes: object) => pressKey({ key: ' ' }, attributes).presses
    expect(presses({ role: 'radio', 'aria-checked': true })).toBe(0)
    expect(presses({ role: 'checkbox', 'aria-disabled': true })).toBe(0)
    expect(presses({ role: 'radio', 'aria-checked': false })).toBe(1)
    expect(presses({ role: 'checkbox', 'aria-checked': true })).toBe(1)
})
