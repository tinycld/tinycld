// @vitest-environment happy-dom
//
// The cases that `tests/e2e/setup-steps.spec.ts` does not have: that spec hides one app and goes on.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import AppsStep, {
    useIsStepVisible,
} from '@tinycld/core/client/internal/components/setup/steps/AppsStep'
import { useSetupFooterStore } from '@tinycld/core/client/internal/lib/stores/setup-footer-store'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'

const SHOP = { package: 'shop', label: 'Shop', icon: 'box', href: '/shop' }
const STOCK = { package: 'stock', label: 'Stock', icon: 'box', href: '/stock' }
const TERMS = {
    ...{ package: 'shop', name: 'Shop', version: '2', body: 'You agree.' },
    ...{ state: 'pending', isDeclined: false },
}

const given = vi.hoisted(() => ({
    apps: [] as unknown[],
    role: { isReady: true, isError: false, isOwner: true },
    hidden: new Set<string>(),
    setHidden: vi.fn(),
    terms: {
        entries: [] as unknown[],
        unreadable: [] as unknown[],
        areDecisionsKnown: true,
        isReady: true,
        isError: false,
        retry: () => {},
    },
    decide: vi.fn(),
    updates: { settings: undefined as object | undefined, isError: false },
}))
// The question about automatic updates reads the server; `tests/e2e/setup-updates.spec.ts` has it
vi.mock('@tinycld/core/client/internal/components/settings/updates/use-update-settings', () => ({
    useUpdateSettings: () => ({ ...given.updates, retry: () => {} }),
}))
vi.mock('@tinycld/core/client/lib/packages', () => ({ useSortedPackages: () => given.apps }))
vi.mock('@tinycld/core/client/lib/use-current-role', () => ({ useCurrentRole: () => given.role }))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => ({
    useHiddenApps: () => ({
        hidden: given.hidden,
        isReady: true,
        isError: false,
        retry: () => {},
        setHidden: given.setHidden,
    }),
}))
vi.mock('@tinycld/core/client/internal/lib/terms/use-package-terms', () => ({
    usePackageTermsList: () => given.terms,
    useTermsDecision: ({ onDecided }: { onDecided: (decision: string) => void }) => ({
        decide: (input: { decision: string }) => {
            given.decide(input)
            onDecided(input.decision)
        },
        isPending: false,
    }),
}))

beforeEach(() => {
    given.apps = [SHOP, STOCK]
    given.hidden = new Set()
    // Read, and nothing to ask: a user who cannot change the setting
    given.updates = { settings: {}, isError: false }
    given.role = { isReady: true, isError: false, isOwner: true }
    Object.assign(given.terms, { entries: [], unreadable: [], isReady: true })
    given.setHidden.mockClear()
    given.decide.mockClear()
    useConnectivityStore.setState({ isOnline: true, isServerReachable: true })
})
afterEach(cleanup)

const show = () =>
    render(
        h(GestureHandlerRootView, null, h(OverlayProvider, null, h(AppsStep, { next: vi.fn() })))
    )
const card = (name: string) => screen.getByTestId(`setup-app-${name}`)
const press = (testId: string) => act(() => screen.getByTestId(testId).click())

describe('the step shows', () => {
    const isVisible = () => renderHook(useIsStepVisible).result.current

    it('only for the owner', () => {
        expect(isVisible()).toBe(true)
        given.role.isOwner = false
        expect(isVisible()).toBe(false)
    })

    it('with no app, only when the owner can turn automatic updates on', () => {
        given.apps = []
        given.updates = { settings: { auto: { writable: true } }, isError: false }
        expect(isVisible()).toBe(true)
        given.updates.settings = { auto: { writable: false } }
        expect(isVisible()).toBe(false)
        // The user cannot read the setting
        given.updates.settings = {}
        expect(isVisible()).toBe(false)
    })

    it('with no app, after the settings are read, and the setup does not wait for a failed read', () => {
        given.apps = []
        given.updates.settings = undefined
        expect(isVisible()).toBeUndefined()
        given.updates.isError = true
        expect(isVisible()).toBe(false)
    })

    it('after the role is known, and the setup does not wait for a role that failed', () => {
        given.role = { isReady: false, isError: false, isOwner: false }
        expect(isVisible()).toBeUndefined()
        given.role.isError = true
        expect(isVisible()).toBe(false)
    })
})

it('hides an app and shows it again', () => {
    given.hidden = new Set(['stock'])
    show()
    expect(card('shop').getAttribute('aria-checked')).toBe('true')
    expect(card('stock').getAttribute('aria-checked')).toBe('false')
    press('setup-app-shop')
    press('setup-app-stock')
    expect(given.setHidden.mock.calls).toEqual([
        ['shop', true],
        ['stock', false],
    ])
})

it('asks for the terms of an app, and shows a hidden app only after Agree', () => {
    given.terms.entries = [TERMS]
    given.hidden = new Set(['shop'])
    show()
    expect(card('shop').getAttribute('aria-checked')).toBe('false')
    expect(card('shop').textContent).toContain('terms')
    press('setup-app-shop')
    expect(given.setHidden).not.toHaveBeenCalled()
    press('pkg-terms-dialog-agree')
    expect(given.decide).toHaveBeenCalledWith({
        package: 'shop',
        version: '2',
        decision: 'accepted',
    })
    expect(given.setHidden.mock.calls).toEqual([['shop', false]])
})

it('leaves an app as it is after Decline', () => {
    given.terms.entries = [TERMS]
    show()
    press('setup-app-shop')
    press('pkg-terms-dialog-decline')
    expect(given.setHidden).not.toHaveBeenCalled()
    expect(card('shop').getAttribute('aria-checked')).toBe('false')
})

it('offers no choice for an app whose terms cannot be read', () => {
    given.terms.unreadable = [{ package: 'shop', name: 'Shop' }]
    show()
    expect(card('shop').getAttribute('aria-disabled')).toBe('true')
    expect(card('shop').textContent).toContain('cannot be read')
})

const isContinueDisabled = () => useSetupFooterStore.getState().action?.isDisabled

it('holds Continue while the question about updates loads, so that nobody passes it unseen', () => {
    vi.useFakeTimers()
    given.updates.settings = undefined
    show()
    expect(isContinueDisabled()).toBe(true)
    // No answer for a long time: the step must not hold the setup
    act(() => void vi.advanceTimersByTime(5_000))
    expect(isContinueDisabled()).toBe(false)
    expect(screen.getByTestId('setup-updates-failure')).toBeTruthy()
    vi.useRealTimers()
})

it('gives Continue back when the question cannot be read', () => {
    given.updates = { settings: undefined, isError: true }
    show()
    expect(isContinueDisabled()).toBe(false)
    expect(screen.getByTestId('setup-updates-failure')).toBeTruthy()
})

it('shows no card before the terms are known, and Continue is there', () => {
    given.terms.isReady = false
    show()
    expect(screen.queryAllByRole('checkbox')).toEqual([])
    expect(useSetupFooterStore.getState().action).toMatchObject({ isDisabled: false })
})
