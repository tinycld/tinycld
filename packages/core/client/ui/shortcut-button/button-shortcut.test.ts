// @vitest-environment happy-dom
import { cleanup, render, renderHook } from '@testing-library/react'
import { createMatcher } from '@tinycld/core/client/lib/shortcuts/matcher'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { resetScopes, useShortcutScope } from '@tinycld/core/client/lib/shortcuts/scopes'
import { LayerScope } from '@tinycld/core/client/ui/overlay/escape'
import { useButtonShortcut } from '@tinycld/core/client/ui/shortcut-button/use-button-shortcut'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// A dialog or a screen mounts inside a route that has the focus
vi.mock('one', () => import('../../../../../tests/focus-effect'))

const KEYS = { keys: '$mod+Enter', allowInInputs: true }

interface ButtonProps {
    onPress: () => void
    isDisabled?: boolean
}

function LayerButton({ onPress, isDisabled = false }: ButtonProps) {
    useButtonShortcut({
        label: 'Save',
        shortcut: { ...KEYS, scope: 'modal' },
        isDisabled,
        onPress,
    })
    return null
}

function renderInLayer(button: ButtonProps, isActive = true) {
    const child = createElement(LayerButton, button)
    render(createElement(LayerScope, { onEscape: () => {}, isActive }, child))
}

const press = () => createMatcher().feedAtom('$mod+Enter', { inInput: false })

afterEach(() => {
    cleanup()
    const state = useShortcutRegistry.getState()
    for (const id of Array.from(state.shortcuts.keys())) state.unregister(id)
    resetScopes()
})

describe('useButtonShortcut', () => {
    it('presses the button on its keys', () => {
        const onPress = vi.fn()
        renderInLayer({ onPress })
        expect(press()).toBe(true)
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    // The first press can open a dialog, and a repeat of a held key would answer it
    it('takes the key of a repeat, and does not press the button', () => {
        const onPress = vi.fn()
        renderInLayer({ onPress })
        const repeat = { inInput: false, isRepeat: true }
        expect(createMatcher().feedAtom('$mod+Enter', repeat)).toBe(true)
        expect(onPress).not.toHaveBeenCalled()
    })

    it('leaves the key alone while the button is disabled', () => {
        const onPress = vi.fn()
        renderInLayer({ onPress, isDisabled: true })
        expect(press()).toBe(false)
        expect(onPress).not.toHaveBeenCalled()
    })

    // A sheet keeps its content through the exit animation. A second ⌘↵ must not run the action again.
    it('leaves the key alone while its layer is closing', () => {
        const onPress = vi.fn()
        renderInLayer({ onPress }, false)
        expect(press()).toBe(false)
        expect(onPress).not.toHaveBeenCalled()
    })

    // The button of a screen registers before the scope effect of the screen runs
    it('fires on a screen with the scope owner of the screen', () => {
        const onPress = vi.fn()
        renderHook(() => {
            const scopeOwner = useShortcutScope('list')
            useButtonShortcut({
                label: 'Save',
                shortcut: { ...KEYS, scope: 'list' },
                isDisabled: false,
                onPress,
                scopeOwner,
            })
        })
        expect(press()).toBe(true)
        expect(onPress).toHaveBeenCalledTimes(1)
    })
})
