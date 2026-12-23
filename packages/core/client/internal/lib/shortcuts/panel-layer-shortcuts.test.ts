// @vitest-environment happy-dom
//
// A panel layer (an overlay Drawer) holds content of the screen and pushes no shortcut scope, so a key in it is read as
// if no layer were open: a ⌘↵ in a field of the panel fires, and the Escape of a screen runs before the panel closes.
import { act, cleanup, render } from '@testing-library/react'
import { ShortcutsProvider } from '@tinycld/core/client/internal/lib/shortcuts/provider.web'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { pushScope, resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import { resetLayers, useOverlayLayer } from '@tinycld/core/client/ui/overlay/layer-stack'
import { createElement, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('one', () => ({ useFocusEffect: () => {} }))

// `$mod` is read from the platform when the key library loads: an Apple one here
vi.hoisted(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
})

afterEach(() => {
    cleanup()
    const state = useShortcutRegistry.getState()
    for (const id of Array.from(state.shortcuts.keys())) state.unregister(id)
    resetScopes()
    resetLayers()
})

const NO_NODES = () => []
// The TextInput of react-native-web does this, so a bubble listener of the window never gets the key
const stopKey = (event: ReactKeyboardEvent) => event.stopPropagation()

function Panel({ onDismiss }: { onDismiss: () => void }) {
    useOverlayLayer({
        isOpen: true,
        nodes: NO_NODES,
        onDismiss,
        dismissOnOutside: false,
        dismissOnEscape: true,
        isModal: false,
        isPanel: true,
    })
    return createElement('input', { 'data-testid': 'panel-field', onKeyDown: stopKey })
}

function screenShortcut(keys: string, run: () => void) {
    // The screen that owns the shortcut holds the keyboard
    pushScope('compose')
    act(() => {
        useShortcutRegistry.getState().register({
            id: `test.${keys}`,
            keys,
            scope: 'compose',
            description: keys,
            allowInInputs: true,
            run,
        })
    })
}

function typeInPanel(onDismiss: () => void, init: KeyboardEventInit) {
    const panel = createElement(Panel, { onDismiss })
    const field = render(createElement(ShortcutsProvider, null, panel)).getByTestId('panel-field')
    field.focus()
    act(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }))
    })
}

describe('shortcuts with a panel layer open', () => {
    it('fires a ⌘↵ that is typed in a field of the panel', () => {
        const run = vi.fn()
        screenShortcut('$mod+Enter', run)
        typeInPanel(() => {}, { key: 'Enter', metaKey: true })
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('runs the Escape of the screen before the panel closes', () => {
        const order: string[] = []
        screenShortcut('Escape', () => order.push('screen'))
        typeInPanel(() => order.push('panel'), { key: 'Escape' })
        expect(order[0]).toBe('screen')
    })
})
