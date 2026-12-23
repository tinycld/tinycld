// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import {
    activeScopeEntries,
    pushScope,
    resetScopes,
    type ScopeOptions,
    useShortcutScope,
} from '@tinycld/core/client/lib/shortcuts/scopes'
import type { Scope } from '@tinycld/core/client/lib/shortcuts/types'
import { createElement, type ReactNode } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { ScreenFocus } from '../../../../../tests/focus-effect'

vi.mock('one', () => import('../../../../../tests/focus-effect'))

afterEach(() => {
    cleanup()
    resetScopes()
})

interface Props {
    scope: Scope
    options?: ScopeOptions
}

const screen = (initial: Props) => {
    const focus = { current: true }
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(ScreenFocus.Provider, { value: focus.current }, children)
    const hook = renderHook(({ scope, options }: Props) => useShortcutScope(scope, options), {
        initialProps: initial,
        wrapper,
    })
    return {
        id: () => hook.result.current(),
        set: (next: Props, isFocused = focus.current) => {
            focus.current = isFocused
            hook.rerender(next)
        },
    }
}

const EVERY: Scope[] = ['list', 'thread', 'compose', 'modal']
// The entries from the newest one down, as long as each is active under those above it
const stack = () => activeScopeEntries().map(({ id, scope }) => ({ id, scope }))

test('takes a new scope while the screen is open, and keeps its id', () => {
    const list = screen({ scope: 'list' })
    const id = list.id()

    list.set({ scope: 'thread' })
    expect(stack()).toEqual([{ id, scope: 'thread' }])
    expect(list.id()).toBe(id)
})

test('keeps the place of the screen below the entries above it when its scope changes', () => {
    const lower = screen({ scope: 'compose', options: { activeUnder: EVERY } })
    const upper = pushScope('thread', { activeUnder: ['modal'] })
    const dialog = pushScope('modal')

    lower.set({ scope: 'list', options: { activeUnder: EVERY } })
    expect(stack()).toEqual([
        { id: dialog, scope: 'modal' },
        { id: upper, scope: 'thread' },
        { id: lower.id(), scope: 'list' },
    ])
})

test('does not put a screen above a newer one when its scope changes', () => {
    const list = screen({ scope: 'list' })
    list.id()
    const form = pushScope('compose')

    list.set({ scope: 'thread' })
    expect(stack()).toEqual([{ id: form, scope: 'compose' }])
})

test('takes a new `activeUnder` while the screen is open', () => {
    const list = screen({ scope: 'list' })
    const id = list.id()
    const form = pushScope('compose')
    expect(stack()).toEqual([{ id: form, scope: 'compose' }])

    list.set({ scope: 'list', options: { activeUnder: ['compose'] } })
    expect(stack()).toEqual([
        { id: form, scope: 'compose' },
        { id, scope: 'list' },
    ])

    list.set({ scope: 'list' })
    expect(stack()).toEqual([{ id: form, scope: 'compose' }])
})

test('goes below an entry that its new `activeUnder` names', () => {
    const form = pushScope('compose')
    const list = screen({ scope: 'list' })

    list.set({ scope: 'list', options: { activeUnder: ['compose'] } })
    expect(stack()).toEqual([
        { id: form, scope: 'compose' },
        { id: list.id(), scope: 'list' },
    ])
})

test('leaves the stack while it is off, also when its screen gets the focus', () => {
    const list = screen({ scope: 'list' })
    const id = list.id()

    list.set({ scope: 'list', options: { isOff: true } })
    expect(stack()).toEqual([])

    list.set({ scope: 'list', options: { isOff: true } }, false)
    list.set({ scope: 'list', options: { isOff: true } }, true)
    expect(stack()).toEqual([])

    list.set({ scope: 'list' })
    expect(stack()).toEqual([{ id, scope: 'list' }])
})

test('does not come back on a screen without the focus', () => {
    const list = screen({ scope: 'list', options: { isOff: true } })
    const id = list.id()

    list.set({ scope: 'list', options: { isOff: true } }, false)
    list.set({ scope: 'list' })
    expect(stack()).toEqual([])

    list.set({ scope: 'list' }, true)
    expect(stack()).toEqual([{ id, scope: 'list' }])
})

test('uses the new value when a screen gets the focus again', () => {
    const list = screen({ scope: 'list' })
    const id = list.id()

    list.set({ scope: 'list' }, false)
    list.set({ scope: 'thread' })
    expect(stack()).toEqual([])

    list.set({ scope: 'thread' }, true)
    expect(stack()).toEqual([{ id, scope: 'thread' }])
})
