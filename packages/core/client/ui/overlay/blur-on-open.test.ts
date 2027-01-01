// @vitest-environment happy-dom
//
// On native, a press on a button leaves the focus in the field of the page. An overlay that opens above it must take that
// focus, or the keys go to a field that nobody sees.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MobileDrawer } from '@tinycld/core/client/internal/components/workspace/MobileDrawer'
import { AnchoredOverlayController } from '@tinycld/core/client/internal/lib/editor/overlay/AnchoredOverlayController'
import {
    publishUiMessage,
    resetUiMessageBus,
} from '@tinycld/core/client/internal/lib/editor/overlay/ui-message-bus'
import { UI_SHOW_POPOVER } from '@tinycld/core/client/lib/editor/message-bus/popover-protocol'
import { makeMessage } from '@tinycld/core/client/lib/editor/message-bus/types'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBody, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import type { ReactElement, ReactNode } from 'react'
import { Keyboard, Platform, Text, TextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

// Node cannot load it. Only the list of an editor on iOS uses it.
vi.mock('react-native-screens', () => ({
    FullWindowOverlay: ({ children }: { children: ReactNode }) => children,
}))

const noop = () => {}
const dialog = (presentation: 'dialog' | 'sheet', isOpen: boolean, children: ReactNode) =>
    h(Dialog, { title: 'Cog', presentation, isOpen, onClose: noop }, children)
const popover = (
    props: { presentation: 'popover' | 'sheet'; pointerTransparent?: boolean },
    isOpen: boolean,
    children: ReactNode
) => h(Popover, { anchor: { x: 1, y: 1 }, isOpen, onOpenChange: noop, ...props }, children)

const PANELS = {
    dialog: (isOpen, children) => dialog('dialog', isOpen, children),
    'dialog as a sheet': (isOpen, children) => dialog('sheet', isOpen, children),
    sheet: (isOpen, children) => h(Sheet, { isOpen, onClose: noop }, children),
    drawer: (isOpen, children) =>
        h(Drawer, { isOpen, onClose: noop }, h(DrawerContent, null, h(DrawerBody, null, children))),
    popover: (isOpen, children) => popover({ presentation: 'popover' }, isOpen, children),
    'popover as a sheet': (isOpen, children) =>
        popover({ presentation: 'sheet' }, isOpen, children),
} satisfies Record<string, (isOpen: boolean, children: ReactNode) => ReactElement>
const ALL = Object.keys(PANELS) as (keyof typeof PANELS)[]
const NOT_THE_DRAWER = ALL.filter(name => name !== 'drawer')

// The web build of React Native does not have this reader of the keyboard
Object.assign(Keyboard, { metrics: () => undefined })

const webOS = Platform.OS
/** Each field that the kit took the focus from. */
let blurred: (string | undefined)[] = []

beforeEach(() => {
    blurred = []
    vi.spyOn(TextInput.State, 'blurTextInput').mockImplementation(input => {
        const element = input as unknown as HTMLElement | null
        // The modal of the Drawer closes the keyboard when it opens, also with no focused field
        if (!element) return
        // It takes the focus from the holder too, which holds no key of the user
        if (element.dataset.testid === 'layer-focus-holder') return element.blur()
        blurred.push(element.dataset.testid)
        element.blur()
    })
})

afterEach(() => {
    cleanup()
    resetLayers()
    resetUiMessageBus()
    act(() => useWorkspaceStore.setState({ isDrawerOpen: false }))
    vi.restoreAllMocks()
    Platform.OS = webOS
})

const field = (testID: string, autoFocus = false) =>
    h(TextInput, { testID, autoFocus, key: testID })
const focus = (testID: string) => act(() => screen.getByTestId(testID).focus())
const root = (overlay: ReactNode) =>
    h(
        GestureHandlerRootView,
        null,
        h(OverlayProvider, null, h(DrawerHost, null, field('page'), overlay))
    )

/** The field of the page has the focus, and then the overlay opens. */
function openAbovePage(overlay: (isOpen: boolean) => ReactElement) {
    const { rerender } = render(root(overlay(false)))
    focus('page')
    rerender(root(overlay(true)))
    return { renderAgain: () => rerender(root(overlay(true))) }
}

describe.each(['ios', 'android'] as const)('on %s', os => {
    beforeEach(() => {
        setOS(os)
    })

    test.each(ALL)('a %s takes the focus from the field of the page when it opens', name => {
        openAbovePage(isOpen => PANELS[name](isOpen, h(Text, null, 'content')))
        // React DOM puts the focus back after the commit, and the modal of the Drawer then takes it again
        expect(new Set(blurred)).toEqual(new Set(['page']))
    })

    // On Android, a blur closes the keyboard also when another field has the focus, so it must come before that focus.
    // The modal of the Drawer takes each focus that it finds when it opens. React Native Web tells it at once of the inner
    // field, and a device tells it later.
    test.each(NOT_THE_DRAWER)('a %s leaves the focus in its own field with `autoFocus`', name => {
        openAbovePage(isOpen => PANELS[name](isOpen, field('inner', true)))
        expect(blurred).toEqual(['page'])
        expect(document.activeElement).toBe(screen.getByTestId('inner'))
    })

    test.each(ALL)('a %s takes no focus after it opened', name => {
        const { renderAgain } = openAbovePage(isOpen => PANELS[name](isOpen, field('inner')))
        blurred = []
        focus('inner')
        renderAgain()
        expect(blurred).toEqual([])
    })

    test('a layer takes the focus from the field of the layer below it', () => {
        const overlay = (isOpen: boolean) =>
            PANELS.drawer(true, [
                field('below'),
                h('div', { key: 'q' }, PANELS.dialog(isOpen, null)),
            ])
        const { rerender } = render(root(overlay(false)))
        focus('below')
        blurred = []
        rerender(root(overlay(true)))
        expect(blurred).toEqual(['below'])
    })

    test('the sidebar of a phone takes the focus from the field of the page', () => {
        render(root(h(MobileDrawer, { isVisible: true }, h(Text, null, 'sidebar'))))
        focus('page')
        act(() => useWorkspaceStore.getState().setDrawerOpen(true))
        expect(blurred).toEqual(['page'])
    })

    // It is only a text beside the finger. React Native Web moves the focus into its window.
    test('a tooltip leaves the focus', () => {
        const tooltip = { presentation: 'popover', pointerTransparent: true } as const
        openAbovePage(isOpen => popover(tooltip, isOpen, h(Text, null, 'content')))
        expect(blurred).toEqual([])
    })
})

describe('on ios', () => {
    // The user types on while it shows
    test('the list of an editor below its caret leaves the focus', async () => {
        setOS('ios')
        const editor = {
            current: {
                measureInWindow: (answer: (...box: number[]) => void) => answer(0, 0, 300, 300),
            },
        }
        const registry = { names: () => h(Text, { testID: 'names' }, 'names') }
        render(root(h(AnchoredOverlayController, { webViewRef: editor, registry })))
        focus('page')
        const rect = { top: 1, left: 1, width: 1, height: 1, scrollX: 0, scrollY: 0 }
        const show = makeMessage('ui', UI_SHOW_POPOVER, { kind: 'names', rect }, 'r1')
        act(() => publishUiMessage(show))
        await waitFor(() => screen.getByTestId('names'))
        // A list that is higher than its room scrolls
        const list = screen.getByTestId('editor-popover')
        expect(list.contains(screen.getByTestId('names'))).toBe(true)
        expect(blurred).toEqual([])
        expect(document.activeElement).toBe(screen.getByTestId('page'))
    })
})

test.each(NOT_THE_DRAWER)('on web, a %s leaves the blur to the browser', name => {
    openAbovePage(isOpen => PANELS[name](isOpen, h(Text, null, 'content')))
    expect(blurred).toEqual([])
})
