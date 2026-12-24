// @vitest-environment happy-dom
//
// Android gives the keys of a hardware keyboard to the last input, or to the first view of the window that can take the
// focus, until another view has the focus. So a layer with no field of its own must hold the focus itself.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render, screen } from '@testing-library/react'
import { MobileDrawer } from '@tinycld/core/client/internal/components/workspace/MobileDrawer'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { ReactElement, ReactNode } from 'react'
import { Platform, Text, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const noop = () => {}
const dialog = (presentation: 'dialog' | 'sheet', isOpen: boolean, children: ReactNode) =>
    h(Dialog, { title: 'Cog', presentation, isOpen, onClose: noop }, children)

const PANELS = {
    dialog: (isOpen, children) => dialog('dialog', isOpen, children),
    'dialog as a sheet': (isOpen, children) => dialog('sheet', isOpen, children),
    sheet: (isOpen, children) => h(Sheet, { isOpen, onClose: noop }, children),
    drawer: (isOpen, children) =>
        h(Drawer, { isOpen, onClose: noop }, h(DrawerContent, null, h(DrawerBody, null, children))),
} satisfies Record<string, (isOpen: boolean, children: ReactNode) => ReactElement>
const ALL = Object.keys(PANELS) as (keyof typeof PANELS)[]
const NOT_THE_DRAWER = ALL.filter(name => name !== 'drawer')

const HOLDER = 'layer-focus-holder'
const webOS = Platform.OS

afterEach(() => {
    cleanup()
    resetLayers()
    act(() => useWorkspaceStore.setState({ isDrawerOpen: false }))
    Platform.OS = webOS
})

const text = h(Text, null, 'content')
const field = (testID: string, autoFocus = false) =>
    h(TextInput, { testID, autoFocus, key: testID })
const root = (overlay: ReactNode) =>
    h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(DrawerHost, null, field('page'), overlay))
    )

describe('on android', () => {
    beforeEach(() => {
        setOS('android')
    })

    test.each(NOT_THE_DRAWER)('a %s with no field holds the focus until it closes', name => {
        const { rerender } = render(root(PANELS[name](true, text)))
        expect(document.activeElement).toBe(screen.getByTestId(HOLDER))
        rerender(root(PANELS[name](false, text)))
        expect(document.activeElement).toBe(document.body)
    })

    // The modal of the Drawer takes each focus that it finds when it opens. React Native Web tells it at once of the
    // holder, and a device tells it later. Android goes on to serve the last input, and that is the holder in both cases.
    test('a drawer has the holder before its content', () => {
        render(root(PANELS.drawer(true, field('inner'))))
        const [first] = document.querySelectorAll('[role="dialog"] input, [aria-modal] input')
        expect(first).toBe(screen.getByTestId(HOLDER))
    })

    test.each(NOT_THE_DRAWER)('a field with `autoFocus` in a %s gets the focus', name => {
        render(root(PANELS[name](true, field('inner', true))))
        expect(document.activeElement).toBe(screen.getByTestId('inner'))
    })

    // Android itself moves the focus there, so a test can show only the order
    test('the first view that can take the focus does nothing for a key', () => {
        render(root(PANELS.dialog(false, text)))
        const first = document.querySelector('[tabindex="0"], input, button, a[href]')
        expect(first).toBe(screen.getByTestId('focus-park'))
        expect(first?.tagName).toBe('DIV')
        expect(first?.getAttribute('role')).toBeNull()
    })

    test('the sidebar of a phone holds the focus while it is open', () => {
        render(root(h(MobileDrawer, { isVisible: true }, text)))
        expect(screen.queryByTestId(HOLDER)).toBeNull()
        act(() => useWorkspaceStore.getState().setDrawerOpen(true))
        expect(document.activeElement).toBe(screen.getByTestId(HOLDER))
        act(() => useWorkspaceStore.getState().setDrawerOpen(false))
        expect(screen.queryByTestId(HOLDER)).toBeNull()
    })
})

test.each(['ios', 'web'] as const)('on %s, a layer needs no holder', os => {
    setOS(os)
    render(root(ALL.map(name => h('div', { key: name }, PANELS[name](true, text)))))
    expect(screen.queryByTestId(HOLDER)).toBeNull()
    expect(screen.queryByTestId('focus-park')).toBeNull()
})
