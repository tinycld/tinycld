// @vitest-environment happy-dom
//
// The key library calls the provider only for keys some shortcut uses, so a
// key no shortcut uses must still end a sequence that is waiting for its next
// key: typing "t", "o", "t" as text must not run "t t".
import { act, cleanup, render } from '@testing-library/react'
import { ShortcutsProvider } from '@tinycld/core/client/internal/lib/shortcuts/provider.web'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('one', () => ({ useFocusEffect: () => {} }))

function clearRegistry() {
    const state = useShortcutRegistry.getState()
    for (const id of Array.from(state.shortcuts.keys())) state.unregister(id)
}

afterEach(() => {
    cleanup()
    clearRegistry()
    resetScopes()
})

function listen(keys: string) {
    const run = vi.fn()
    act(() => {
        useShortcutRegistry.getState().register({
            id: `test.${keys}`,
            keys,
            scope: 'global',
            description: keys,
            run,
        })
    })
    render(createElement(ShortcutsProvider, null, createElement('div')))
    return run
}

function type(keys: string[]) {
    for (const key of keys) {
        act(() => {
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
        })
    }
}

describe('shortcut sequences', () => {
    it('runs "t t" when the two keys come one after the other', () => {
        const run = listen('t t')
        type(['t', 't'])
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('does not run "t t" when a key no shortcut uses comes between', () => {
        const run = listen('t t')
        type(['t', 'o', 'r', '-', 't'])
        expect(run).not.toHaveBeenCalled()
    })

    it('keeps the sequence open across a modifier key pressed alone', () => {
        const run = listen('t Shift+?')
        type(['t', 'Shift'])
        act(() => {
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true })
            )
        })
        expect(run).toHaveBeenCalledTimes(1)
    })
})
