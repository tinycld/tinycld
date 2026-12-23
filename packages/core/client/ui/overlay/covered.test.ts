// @vitest-environment happy-dom
//
// Content under a cover (the terms of a package) stays mounted. Nothing that it does by itself may come up over the
// cover or take keys from it: a dialog that it opens stays closed, and its shortcuts, also `global` ones, do not run.
import { cleanup, render, renderHook } from '@testing-library/react'
import { createMatcher } from '@tinycld/core/client/lib/shortcuts/matcher'
import { useShortcutRegistry } from '@tinycld/core/client/lib/shortcuts/registry'
import { resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import type { Shortcut } from '@tinycld/core/client/lib/shortcuts/types'
import { useRegisterShortcut } from '@tinycld/core/client/lib/shortcuts/use-register'
import {
    CoveredProvider,
    coveredInputProps,
    isRouteCovered,
    packageOfRoute,
    useOpenUnlessCovered,
} from '@tinycld/core/client/ui/overlay/covered'
import { createElement, Fragment, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('one', () => ({ useFocusEffect: () => {} }))

afterEach(() => {
    cleanup()
    const state = useShortcutRegistry.getState()
    for (const id of Array.from(state.shortcuts.keys())) state.unregister(id)
    resetScopes()
})

const press = (keys: string) => createMatcher().feedAtom(keys, { inInput: false })

const globalShortcut = (keys: string, run: () => void): Shortcut => ({
    id: `t.${keys}`,
    keys,
    scope: 'global',
    description: keys,
    run,
})

function GlobalShortcut({ shortcut }: { shortcut: Shortcut }) {
    useRegisterShortcut(shortcut)
    return null
}

const covered = (isCovered: boolean, shortcut: Shortcut) =>
    createElement(
        CoveredProvider,
        { value: isCovered },
        createElement(GlobalShortcut, { shortcut })
    )

describe('shortcuts under a cover', () => {
    it('a global one of the covered content runs only after the cover goes', () => {
        const run = vi.fn()
        const shortcut = globalShortcut('$mod+f', run)
        const { rerender } = render(covered(true, shortcut))
        expect(press('$mod+f')).toBe(false)
        expect(run).not.toHaveBeenCalled()

        rerender(covered(false, shortcut))
        expect(press('$mod+f')).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('one outside a cover runs', () => {
        const run = vi.fn()
        render(createElement(GlobalShortcut, { shortcut: globalShortcut('/', run) }))
        expect(press('/')).toBe(true)
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('the cover of one route leaves the shortcuts of the others', () => {
        const zooRun = vi.fn()
        const acmeRun = vi.fn()
        const closed = new Set(['zoo'])
        render(
            createElement(
                Fragment,
                null,
                covered(isRouteCovered('zoo', closed), globalShortcut('$mod+f', zooRun)),
                covered(isRouteCovered('acme', closed), globalShortcut('$mod+g', acmeRun))
            )
        )
        expect(press('$mod+f')).toBe(false)
        expect(press('$mod+g')).toBe(true)
        expect(zooRun).not.toHaveBeenCalled()
        expect(acmeRun).toHaveBeenCalledTimes(1)
    })
})

describe('isRouteCovered', () => {
    const closed = new Set(['zoo'])

    it('covers the routes of a closed package only', () => {
        expect(isRouteCovered('zoo', closed)).toBe(true)
        expect(isRouteCovered('acme', closed)).toBe(false)
        expect(isRouteCovered('settings', closed)).toBe(false)
    })

    // A package with no layout gives a route the name of its file, not the name of the package
    it('covers the route of a closed package that has no layout', () => {
        expect(isRouteCovered('zoo/index', closed)).toBe(true)
        expect(isRouteCovered('acme/index', closed)).toBe(false)
    })
})

it('packageOfRoute reads the package from the name of a route', () => {
    expect(packageOfRoute('zoo')).toBe('zoo')
    expect(packageOfRoute('zoo/index')).toBe('zoo')
    expect(packageOfRoute('zoo/[id]')).toBe('zoo')
})

describe('coveredInputProps', () => {
    it('makes a covered input read-only and takes its autofocus away', () => {
        const readOnly = { autoFocus: false, editable: false }
        expect(coveredInputProps(true, { autoFocus: true })).toEqual(readOnly)
        expect(coveredInputProps(true, { editable: true })).toEqual(readOnly)
    })

    it('keeps the values of the caller under no cover', () => {
        const own = { autoFocus: true, editable: false }
        expect(coveredInputProps(false, own)).toEqual(own)
        expect(coveredInputProps(false, {})).toEqual({ autoFocus: undefined, editable: undefined })
    })
})

describe('useOpenUnlessCovered', () => {
    const isOpenUnder = (isCovered: boolean, isOpen: boolean) => {
        const wrapper = ({ children }: { children: ReactNode }) =>
            createElement(CoveredProvider, { value: isCovered }, children)
        return renderHook(() => useOpenUnlessCovered(isOpen), { wrapper }).result.current
    }

    it('keeps an open dialog closed under a cover', () => {
        expect(isOpenUnder(true, true)).toBe(false)
    })

    it('leaves it as it is under no cover', () => {
        expect(isOpenUnder(false, true)).toBe(true)
        expect(isOpenUnder(false, false)).toBe(false)
        expect(renderHook(() => useOpenUnlessCovered(true)).result.current).toBe(true)
    })
})
