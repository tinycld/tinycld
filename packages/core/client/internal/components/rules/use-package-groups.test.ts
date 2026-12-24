// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { usePackageGroups } from '@tinycld/core/client/internal/components/rules/use-package-groups'
import { afterEach, expect, test, vi } from 'vitest'

// `use-hidden-apps.test.ts` and `use-package-terms.test.ts` have the real reads
const NONE = vi.hoisted(() => new Set<string>())
const state = vi.hoisted(() => ({
    hidden: { hidden: NONE, isReady: true, isError: false },
    terms: { declared: NONE, unknown: NONE, failed: NONE, pending: NONE },
}))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => ({
    useHiddenNames: () => state.hidden,
}))
vi.mock('@tinycld/core/client/internal/lib/terms/use-package-terms', () => ({
    useTermsFacts: () => state.terms,
}))
vi.mock('@tinycld/core/client/lib/packages', () => {
    const sorted = ['stock', 'shop'].map(name => ({ package: name, label: name.toUpperCase() }))
    return { useSortedPackages: () => sorted, usePackages: () => [] }
})

const open = { ...state }
afterEach(() => {
    cleanup()
    Object.assign(state, open)
})

const SHOP = new Set(['shop'])
const ITEMS = [{ pkg: 'shop' }, { pkg: 'core' }, { pkg: 'stock' }]
const labels = () =>
    renderHook(() => usePackageGroups(ITEMS)).result.current.map(({ label }) => label)

test('core is first, then the open apps in the order of the rail', () => {
    expect(labels()).toEqual(['General', 'STOCK', 'SHOP'])
    state.terms = { ...open.terms, declared: SHOP }
    expect(labels()).toEqual(['General', 'STOCK', 'SHOP'])
})

test('an app that is turned off, or whose terms are not accepted, gives no choice', () => {
    state.hidden = { ...open.hidden, hidden: SHOP }
    expect(labels()).toEqual(['General', 'STOCK'])
    state.hidden = open.hidden
    state.terms = { ...open.terms, declared: SHOP, pending: SHOP }
    expect(labels()).toEqual(['General', 'STOCK'])
})

test('before the answers the menu has core, and never an app whose terms are not known', () => {
    state.hidden = { ...open.hidden, isReady: false }
    expect(labels()).toEqual(['General'])
    // A failed read of the hidden apps opens the apps. One of the terms does not.
    state.hidden = { ...open.hidden, isReady: false, isError: true }
    state.terms = { ...open.terms, declared: SHOP, unknown: SHOP, failed: SHOP }
    expect(labels()).toEqual(['General', 'STOCK'])
})
