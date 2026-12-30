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
import { holdLayerFocus } from '@tinycld/core/client/ui/overlay/focus-holder'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { isUserField } from '@tinycld/core/client/ui/overlay/user-field'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { ReactElement, ReactNode } from 'react'
import { Keyboard, Platform, Text, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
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
    vi.restoreAllMocks()
})

const nextFrame = () => act(() => new Promise<void>(done => requestAnimationFrame(() => done())))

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

    test.each(NOT_THE_DRAWER)('a %s with no field holds the focus until it closes', async name => {
        const { rerender } = render(root(PANELS[name](true, text)))
        expect(document.activeElement).toBe(screen.getByTestId(HOLDER))
        rerender(root(PANELS[name](false, text)))
        await nextFrame()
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

    test('the holder is no field of the user', () => {
        render(root(PANELS.dialog(true, field('inner'))))
        expect(isUserField(screen.getByTestId(HOLDER))).toBe(false)
        expect(isUserField(screen.getByTestId('inner'))).toBe(true)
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
    })

    // Its blur can arrive after a removal in the same commit. React DOM gives the focus back to an element that stays, so
    // the test looks at the call
    test.each([
        'sheet',
        'dialog as a sheet',
        'sidebar',
    ] as const)('the holder of a %s goes one frame after its blur', async name => {
        const isSidebar = name === 'sidebar'
        const layer = (isOpen: boolean) =>
            isSidebar ? h(MobileDrawer, { isVisible: true }, text) : PANELS[name](isOpen, text)
        const setOpen = (isOpen: boolean) => {
            act(() => useWorkspaceStore.getState().setDrawerOpen(isSidebar && isOpen))
            rerender(root(layer(isOpen)))
        }
        const { rerender } = render(root(layer(false)))
        setOpen(true)
        const holder = screen.getByTestId(HOLDER)
        const blur = vi.spyOn(TextInput.State, 'blurTextInput')
        setOpen(false)
        expect(blur).toHaveBeenCalledWith(holder)
        expect(screen.getByTestId(HOLDER)).toBe(holder)
        await nextFrame()
        expect(screen.queryByTestId(HOLDER)).toBeNull()
        setOpen(true)
        expect(document.activeElement).toBe(screen.getByTestId(HOLDER))
    })

    // Android opens it when the user starts the app again from its icon
    test('a keyboard for the holder closes, and the holder has the focus again', async () => {
        let show = () => {}
        vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: never) => {
            if (name === 'keyboardDidShow') show = listener
            return { remove: () => {} }
        }) as unknown as typeof Keyboard.addListener)
        const dismiss = vi.spyOn(Keyboard, 'dismiss')
        render(root(PANELS.dialog(true, field('inner'))))
        act(show)
        expect(dismiss).toHaveBeenCalledTimes(1)
        await nextFrame()
        expect(document.activeElement).toBe(screen.getByTestId(HOLDER))

        act(() => screen.getByTestId('inner').focus())
        act(show)
        expect(dismiss).toHaveBeenCalledTimes(1)
        expect(document.activeElement).toBe(screen.getByTestId('inner'))
    })

    // Without it, Android gives the focus to a text that changes, and TalkBack goes there
    test('the holder of the front layer takes the focus back when the field with the focus is gone', async () => {
        const layers = (isFrontOpen: boolean) => [
            h('div', { key: 'below' }, PANELS.dialog(true, field('inner'))),
            h('div', { key: 'front' }, PANELS.dialog(isFrontOpen, text)),
        ]
        const { rerender } = render(root(layers(true)))
        const [below, front] = screen.getAllByTestId(HOLDER)
        act(() => screen.getByTestId('inner').focus())
        act(holdLayerFocus)
        expect(document.activeElement).toBe(front)

        rerender(root(layers(false)))
        await nextFrame()
        act(holdLayerFocus)
        expect(document.activeElement).toBe(below)
    })

    // A `ScrollView` of an older Android takes a focused input for an open keyboard, and the first press only to close it
    test.each([
        [29, 0],
        [30, 1],
    ])('on API %i there are %i holders', (version, count) => {
        vi.spyOn(Platform, 'Version', 'get').mockReturnValue(version)
        render(root(PANELS.dialog(true, text)))
        expect(screen.queryAllByTestId(HOLDER)).toHaveLength(count)
    })
})

test.each(['ios', 'web'] as const)('on %s, a layer needs no holder', os => {
    setOS(os)
    render(root(ALL.map(name => h('div', { key: name }, PANELS[name](true, text)))))
    expect(screen.queryByTestId(HOLDER)).toBeNull()
    expect(screen.queryByTestId('focus-park')).toBeNull()
})
