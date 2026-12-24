// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { PackageTermsScreen } from '@tinycld/core/client/internal/components/settings/PackageTermsScreen'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import type { ReactNode } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

const ENTRY = {
    ...{ package: 'shop', name: 'Shop', version: '2', body: 'You agree.' },
    ...{ state: 'pending', isDeclined: false },
}
const list = vi.hoisted(() => ({
    entries: [] as unknown[],
    unreadable: [],
    areDecisionsKnown: true,
    isReady: true,
    isError: false,
    retry: () => {},
}))
vi.mock('@tinycld/core/client/internal/lib/terms/use-package-terms', () => ({
    usePackageTermsList: () => ({ ...list }),
    useTermsDecision: () => ({ decide: () => {}, isPending: false }),
}))
vi.mock('@tinycld/core/client/internal/components/settings/CoreSettingsScreen', () => ({
    CoreSettingsScreen: ({ children }: { children: ReactNode }) => children,
}))

const setKnown = (isKnown: boolean) =>
    Object.assign(list, { areDecisionsKnown: isKnown, isReady: isKnown, isError: !isKnown })

beforeEach(() => {
    setKnown(true)
    list.entries = [ENTRY]
    useConnectivityStore.setState({ isOnline: true, isServerReachable: true })
})
afterEach(cleanup)

// The inline props make each `rerender` read the mocks again
const page = () =>
    h(GestureHandlerRootView, null, h(OverlayProvider, null, h(PackageTermsScreen, {})))
const open = () => act(() => screen.getByTestId('pkg-terms-open-shop').click())
const agree = () => screen.queryByTestId('pkg-terms-dialog-agree')

it('does not open the dialog again by itself after the decisions were lost', () => {
    const { rerender } = render(page())
    open()
    expect(agree()).not.toBeNull()
    setKnown(false)
    rerender(page())
    expect(agree()).toBeNull()
    setKnown(true)
    rerender(page())
    expect(screen.queryByTestId('pkg-terms-open-shop')).not.toBeNull()
    expect(agree()).toBeNull()
})

it.each([false, true])('says one time why nothing can be saved (declined: %s)', isDeclined => {
    list.entries = [{ ...ENTRY, isDeclined }]
    useConnectivityStore.setState({ isOnline: false })
    render(page())
    open()
    expect(screen.queryAllByText(/can't be saved/)).toHaveLength(1)
})
