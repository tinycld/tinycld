// @vitest-environment happy-dom
import { onKeyUp } from '@tinycld/core/client/internal/lib/on-key-up'
import { beforeEach, expect, it, vi } from 'vitest'

const act = vi.fn()
const release = (key: string) =>
    document.activeElement?.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }))
const button = (name: string) => document.getElementById(name) as HTMLElement

beforeEach(() => {
    act.mockClear()
    document.body.innerHTML = '<button id="one"></button><button id="other"></button>'
    button('one').focus()
})

it('acts one time when the user lets go of the key', () => {
    onKeyUp(' ', act)
    expect(act).not.toHaveBeenCalled()
    release('x')
    expect(act).not.toHaveBeenCalled()
    release(' ')
    release(' ')
    expect(act).toHaveBeenCalledTimes(1)
})

it('does nothing when the focus went to another element', () => {
    onKeyUp(' ', act)
    button('other').focus()
    release(' ')
    button('one').focus()
    release(' ')
    expect(act).not.toHaveBeenCalled()
})

it('does nothing when the element went off', () => {
    onKeyUp(' ', act)
    button('one').setAttribute('aria-disabled', 'true')
    release(' ')
    expect(act).not.toHaveBeenCalled()
})

it('does nothing after the window lost the focus', () => {
    onKeyUp(' ', act)
    window.dispatchEvent(new Event('blur'))
    release(' ')
    expect(act).not.toHaveBeenCalled()
})

it('forgets a key that never came up', () => {
    onKeyUp(' ', act)
    onKeyUp(' ', act)
    release(' ')
    expect(act).toHaveBeenCalledTimes(1)
})
