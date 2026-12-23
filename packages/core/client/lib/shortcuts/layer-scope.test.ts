// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { createMatcher } from '@tinycld/core/client/lib/shortcuts/matcher'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcut } from '@tinycld/core/client/lib/shortcuts/use-register'
import { LayerScope } from '@tinycld/core/client/ui/overlay/escape'
import { createElement, type ReactNode, useMemo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// A dialog opens inside a route that has the focus, where `useFocusEffect` runs on mount
vi.mock('one', async () => {
    const { useEffect } = await import('react')
    return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) }
})

function SubmitShortcut({ id, run }: { id: string; run: () => void }) {
    const shortcut = useMemo<Shortcut>(
        () => ({
            id,
            keys: '$mod+Enter',
            scope: 'modal',
            description: 'Submit',
            allowInInputs: true,
            run,
        }),
        [id, run]
    )
    useRegisterShortcut(shortcut)
    return null
}

const submit = (id: string, run: () => void) => createElement(SubmitShortcut, { id, run })
const layer = (...children: ReactNode[]) =>
    createElement(LayerScope, { onEscape: () => {} }, ...children)
const press = (keys: string) => createMatcher().feedAtom(keys, { inInput: false })

afterEach(() => {
    cleanup()
    const state = useShortcutRegistry.getState()
    for (const id of Array.from(state.shortcuts.keys())) state.unregister(id)
    resetScopes()
})

describe('LayerScope', () => {
    it('gives a shortcut in it the id of the layer, so it fires', () => {
        const run = vi.fn()
        render(layer(submit('t.submit', run)))

        const stamped = useShortcutRegistry.getState().shortcuts.get('t.submit')
        expect(stamped?.scopeId).toEqual(expect.any(Number))
        expect(press('$mod+Enter')).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('fires only the top one of two layers', () => {
        const lower = vi.fn()
        const upper = vi.fn()
        // The second layer opens in a later commit, as in the app. In one commit, the effect of the inner scope runs
        // first, and the inner scope is then below the outer one.
        const { rerender } = render(layer(submit('t.lower', lower), null))
        rerender(layer(submit('t.lower', lower), layer(submit('t.upper', upper))))

        press('$mod+Enter')
        expect(upper).toHaveBeenCalledTimes(1)
        expect(lower).not.toHaveBeenCalled()
    })

    it('runs Escape only while it is active', () => {
        const onEscape = vi.fn()
        const { rerender } = render(createElement(LayerScope, { onEscape, isActive: false }))
        press('Escape')
        expect(onEscape).not.toHaveBeenCalled()

        rerender(createElement(LayerScope, { onEscape, isActive: true }))
        press('Escape')
        expect(onEscape).toHaveBeenCalledTimes(1)
    })
})
