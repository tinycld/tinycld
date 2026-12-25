// @vitest-environment happy-dom
//
// What a screen reader can reach on native while an overlay is open. React Native takes `aria-hidden` for both
// platforms, and it is the attribute that a test can read.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { PackageSidebar } from '@tinycld/core/client/components/workspace/PackageSidebar'
import { ToastRenderer } from '@tinycld/core/client/internal/components/Toast'
import { FrameLayer } from '@tinycld/core/client/internal/components/workspace/FrameLayer'
import { WorkspaceLayout } from '@tinycld/core/client/internal/components/workspace/WorkspaceLayout'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { ReactNode } from 'react'
import { Platform, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

// The frame shows records of the server, and there is none. No test here is about them.
vi.mock('@tinycld/core/client/internal/lib/use-saved-package-order', () => ({
    useSavedPackageOrder: () => ({ names: [] }),
}))
vi.mock('@tinycld/core/client/internal/lib/use-hidden-apps', () => {
    const hidden = new Set<string>()
    return { useHiddenNames: () => ({ hidden, isReady: true, isError: false, retry: () => {} }) }
})
vi.mock('@tinycld/core/client/lib/auth', () => ({ useAuth: () => ({ logout: () => {} }) }))
vi.mock('@tinycld/core/client/internal/lib/use-shown-user', () => {
    const user = { name: 'Test User', email: 'user@example.com' }
    return { useShownUser: () => ({ ...user, avatar: { id: 'u1', ...user } }) }
})
vi.mock('@tinycld/core/client/lib/use-org-info', () => ({ useOrgInfo: () => ({ org: null }) }))
vi.mock('@tinycld/core/client/internal/lib/notify/use-notifications', () => ({
    useUnreadCount: () => 0,
    unreadText: () => '',
    // The list itself stays closed here
    useNotificationMutations: () => ({}),
}))

const page = vi.hoisted(() => ({ pathname: '/cogs' }))
vi.mock('@tinycld/core/client/lib/use-url', () => {
    const readUrl = () => ({ pathname: page.pathname, params: {}, href: page.pathname })
    return { useUrl: readUrl, useReadCommittedUrl: () => readUrl }
})

const PHONE = { width: 390, height: 844 }
const TABLET = { width: 900, height: 1200 }
const webOS = Platform.OS
const webSize = useWindowSizeStore.getState()

beforeEach(() => {
    setOS('ios')
    useWindowSizeStore.setState(PHONE)
})

afterEach(() => {
    cleanup()
    resetLayers()
    act(() => useWorkspaceStore.setState({ isDrawerOpen: false, isMoreOpen: false }))
    useWindowSizeStore.setState(webSize)
    page.pathname = '/cogs'
    Platform.OS = webOS
})

/** The app of `app/_layout.tsx`, with a package that has a sidebar. */
function app(overlays: ReactNode = null) {
    const sidebar = h(Text, { testID: 'sidebar' }, 'sidebar')
    const page = h(PackageSidebar, { sidebar }, h(Text, { testID: 'page' }, 'page'))
    const frame = h(FrameLayer, null, h(WorkspaceLayout, null, page))
    const root = h(OverlayProvider, null, h(DrawerHost, null, frame, h(ToastRenderer), overlays))
    const inGestures = h(GestureHandlerRootView, null, root)
    return h(QueryClientProvider, { client: publicQueryClient }, inGestures)
}

const noop = () => {}
const inside = (name: string) => h(Text, { testID: name }, name)
interface Open {
    isOpen?: boolean
    children?: ReactNode
}
const dialog = ({ isOpen = true, children }: Open = {}) =>
    h(
        Dialog,
        { key: 'dialog', isOpen, onClose: noop, title: 'Dialog', presentation: 'dialog' },
        inside('dialog'),
        children
    )
const sheet = ({ isOpen = true, children }: Open = {}) =>
    h(Sheet, { key: 'sheet', isOpen, onClose: noop }, inside('sheet'), children)
const drawer = ({ isOpen = true, children }: Open = {}) =>
    h(
        Drawer,
        { key: 'drawer', isOpen, onClose: noop },
        h(DrawerContent, null, h(DrawerBody, null, inside('drawer'), children))
    )

const PARTS = ['page', 'nav-more', 'nav-home', 'sidebar', 'sheet', 'drawer', 'dialog', 'popover']

/** The parts that a screen reader can reach. The toasts are always there. */
function reachable() {
    const isReachable = (testID: string) => {
        const element = screen.queryByTestId(testID)
        return element !== null && element.closest('[aria-hidden="true"]') === null
    }
    expect(isReachable('toast-stack')).toBe(true)
    return PARTS.filter(isReachable)
}

describe('on a phone, a screen reader reaches', () => {
    test('the page and the tab bar with no overlay', () => {
        render(app())
        expect(reachable()).toEqual(['page', 'nav-more'])
    })

    test.each([
        ['dialog', dialog],
        ['sheet', sheet],
        ['drawer', drawer],
    ])('only the open %s, and the page again after it', (name, overlay) => {
        const { rerender } = render(app(overlay()))
        expect(reachable()).toEqual([name])
        // A sheet is still there: it slides out
        rerender(app(overlay({ isOpen: false })))
        expect(reachable()).toEqual(['page', 'nav-more'])
    })

    test('only the sidebar drawer', () => {
        render(app())
        act(() => useWorkspaceStore.getState().setDrawerOpen(true))
        expect(reachable()).toEqual(['sidebar'])
        act(() => useWorkspaceStore.getState().setDrawerOpen(false))
        expect(reachable()).toEqual(['page', 'nav-more'])
    })

    test.each([
        ['dialog', 'drawer', dialog, drawer],
        ['sheet', 'drawer', sheet, drawer],
        ['dialog', 'sheet', dialog, sheet],
    ])('only the %s above a %s, and the lower one after it', (upper, lower, above, below) => {
        const { rerender } = render(app(below({ children: above({ isOpen: false }) })))
        expect(reachable()).toEqual([lower])
        rerender(app(below({ children: above() })))
        expect(reachable()).toEqual([upper])
        rerender(app(below({ children: above({ isOpen: false }) })))
        expect(reachable()).toEqual([lower])
    })

    test('only the upper one of two sheets in one host', () => {
        const upper = h(Sheet, { key: 'upper', isOpen: true, onClose: noop }, inside('dialog'))
        const { rerender } = render(app([sheet()]))
        rerender(app([sheet(), upper]))
        expect(reachable()).toEqual(['dialog'])
    })

    // Its owner did not close it: a save is on its way
    test.each([
        ['dialog', dialog],
        ['sheet', sheet],
        ['drawer', drawer],
    ])('the new page after the user left with the %s open', (_name, overlay) => {
        const { rerender } = render(app(overlay()))
        page.pathname = '/gizmos'
        rerender(app(overlay()))
        expect(reachable()).toEqual(['page', 'nav-more'])
    })

    // It has a window of its own, which the system puts in front
    test('the sheet still, below a popover', () => {
        const popover = h(
            Popover,
            {
                isOpen: true,
                anchor: { x: 1, y: 1 },
                presentation: 'popover',
                onOpenChange: noop,
            },
            inside('popover')
        )
        render(app(sheet({ children: popover })))
        expect(reachable()).toEqual(['sheet', 'popover'])
    })
})

test('a sheet that stays open while the frame of the phone goes stays below the dialog above it', () => {
    const { rerender } = render(app([sheet()]))
    rerender(app([sheet(), dialog()]))
    act(() => useWindowSizeStore.setState(TABLET))
    expect(reachable()).toEqual(['dialog'])
})

// The sheet stays in the frame, and the rail comes beside it. React Native gives `aria-hidden` to each platform as
// `accessibilityElementsHidden` and `importantForAccessibility`, but only on a `View`.
test('a phone that turns on its side below an open sheet does not add the rail', () => {
    const { rerender } = render(app(sheet()))
    act(() => useWindowSizeStore.setState({ width: PHONE.height, height: PHONE.width }))
    expect(screen.getByTestId('nav-home')).toBeTruthy()
    expect(reachable()).toEqual(['sheet'])
    act(() => useWindowSizeStore.setState(PHONE))
    expect(reachable()).toEqual(['sheet'])
    act(() => useWindowSizeStore.setState(TABLET))
    rerender(app(sheet({ isOpen: false })))
    expect(reachable()).toEqual(['page', 'nav-home', 'sidebar'])
})

// The wide layout has neither of the two, so nobody could close them there
test.each([
    ['More drawer', 'more-drawer', () => useWorkspaceStore.getState().setMoreOpen(true)],
    ['sidebar', 'package-sidebar-mounted', () => useWorkspaceStore.getState().setDrawerOpen(true)],
])('the %s that a turn takes away stays closed after the turn back', (_name, testID, open) => {
    render(app())
    act(open)
    expect(screen.queryByTestId(testID)).not.toBeNull()
    act(() => useWindowSizeStore.setState({ width: PHONE.height, height: PHONE.width }))
    act(() => useWindowSizeStore.setState(PHONE))
    expect(screen.queryByTestId(testID)).toBeNull()
    expect(reachable()).toEqual(['page', 'nav-more'])
})

test.each([
    ['a phone on its side', { width: PHONE.height, height: PHONE.width }],
    ['a tablet', TABLET],
])('on %s, only a sheet that opens there', (_name, size) => {
    useWindowSizeStore.setState(size)
    render(app(sheet()))
    expect(reachable()).toEqual(['sheet'])
})

test('in a wide window, a drawer hides the rail', () => {
    useWindowSizeStore.setState(TABLET)
    const { rerender } = render(app())
    expect(reachable()).toEqual(['page', 'nav-home', 'sidebar'])
    rerender(app(drawer()))
    expect(reachable()).toEqual(['drawer'])
})

test('on web nothing gets `aria-hidden`: `inert` holds the page there', () => {
    Platform.OS = 'web'
    render(app(dialog()))
    expect(screen.getByTestId('page').closest('[aria-hidden="true"]')).toBeNull()
})
