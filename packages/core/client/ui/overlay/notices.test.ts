// @vitest-environment happy-dom
//
// The messages and the notice of the connection are above each layer, and a press on them closes no layer.
// `overlay-notices.spec.ts` presses real ones in a browser.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ConnectionIndicator } from '@tinycld/core/client/internal/components/ConnectionIndicator'
import { OverlayErrorNotice } from '@tinycld/core/client/internal/components/OverlayErrorNotice'
import { ToastRenderer } from '@tinycld/core/client/internal/components/Toast'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { useConnectionStateStore } from '@tinycld/core/client/internal/lib/stores/connection-state-store'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerBackdrop, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Fragment, type ReactElement, type ReactNode } from 'react'
import { Platform, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

// It asks a server, and there is none
vi.mock('@tinycld/core/client/internal/lib/use-connection-monitor', () => ({
    useConnectionMonitor: () => {},
}))

const content = h(Text, { testID: 'layer', key: 'layer' }, 'layer')
const LAYERS = {
    'centered dialog': onClose =>
        h(Dialog, { isOpen: true, onClose, title: 'Cog', presentation: 'dialog' }, content),
    'sheet of the frame': onClose => h(Sheet, { isOpen: true, onClose }, content),
    drawer: onClose =>
        h(Drawer, { isOpen: true, onClose }, h(DrawerBackdrop), h(DrawerContent, null, content)),
} satisfies Record<string, (onClose: () => void) => ReactElement>
const ALL = Object.keys(LAYERS) as (keyof typeof LAYERS)[]

const webOS = Platform.OS
const connection = useConnectionStateStore.getState()

beforeEach(() => {
    useToastStore.getState().addToast({ title: 'Saved', variant: 'success', duration: 60_000 })
    useConnectionStateStore.setState({ state: 'unreachable' })
})

afterEach(() => {
    cleanup()
    resetLayers()
    useToastStore.setState({ toasts: [] })
    useConnectionStateStore.setState(connection)
    Platform.OS = webOS
})

/** As `app/_layout.tsx`: the notices are declared before the layers of the root host. */
function renderApp(...overlays: ReactNode[]) {
    const frame = h(OverlayHost, { name: 'sheet' })
    const error = h(OverlayErrorNotice, { error: new Error('boom'), retry: async () => {} })
    const notices = h(Fragment, null, h(ToastRenderer), h(ConnectionIndicator), error)
    const app = h(
        OverlayProvider,
        null,
        h(DrawerHost, null, frame, notices, h(Fragment, null, ...overlays))
    )
    render(
        h(QueryClientProvider, { client: publicQueryClient }, h(GestureHandlerRootView, null, app))
    )
}

const NOTICES = ['toast-stack', 'connection-indicator', 'overlay-error']

const zIndexOf = (testID: string) => {
    let at: HTMLElement | null = screen.getByTestId(testID)
    while (at && at.style.position !== 'fixed') at = at.parentElement
    return Number(at?.style.zIndex ?? 0)
}

const press = (target: Element) => {
    act(() => {
        target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }))
    })
    fireEvent.click(target)
}

describe.each(['web', 'ios', 'android'] as const)('on %s', os => {
    beforeEach(() => {
        setOS(os)
    })

    test.each(ALL)('each notice is above a %s', name => {
        renderApp(LAYERS[name](() => {}))
        for (const notice of NOTICES) {
            const layer = screen.getByTestId('layer')
            const place = layer.compareDocumentPosition(screen.getByTestId(notice))
            expect(place & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
            if (os === 'web') expect(zIndexOf(notice)).toBeGreaterThan(9999)
        }
    })

    test.each(ALL)('a message above a %s goes away with a press, and the layer stays', name => {
        const onClose = vi.fn()
        renderApp(LAYERS[name](onClose))
        press(screen.getByLabelText('Dismiss notification'))
        expect(screen.queryByTestId('toast-card')).toBeNull()
        expect(onClose).not.toHaveBeenCalled()
    })

    // With no layer, a press goes through the card to the page. Below a layer is its backdrop, which would close it
    test.each(ALL)('the card of a message takes the presses above a %s', name => {
        renderApp(LAYERS[name](() => {}))
        const card = screen.getByTestId('toast-card')
        expect(getComputedStyle(card).pointerEvents).not.toBe('none')
    })

    test('the card of a message lets a press through to the page', () => {
        renderApp()
        const card = screen.getByTestId('toast-card')
        expect(getComputedStyle(card).pointerEvents).toBe('none')
    })
})

test.each([
    ['a popover', 'auto', false],
    ['a tooltip, which takes no press,', 'none', true],
] as const)('on web, with %s the presses on a card are `%s`', (_, expected, pointerTransparent) => {
    const props = { isOpen: true, onOpenChange: () => {}, anchor: { x: 1, y: 1 } }
    renderApp(h(Popover, { ...props, presentation: 'popover', pointerTransparent }, content))
    const card = screen.getByTestId('toast-card')
    expect(getComputedStyle(card).pointerEvents).toBe(expected)
})

test('on web, a press on a message closes no popover, and a press on the page does', () => {
    // In this state, a press on the notice opens no dialog above the popover
    useConnectionStateStore.setState({ state: 'offline' })
    const onOpenChange = vi.fn()
    const anchor = { x: 1, y: 1 }
    const props = { isOpen: true, onOpenChange, anchor, presentation: 'popover' } as const
    renderApp(h(Popover, props, content))
    press(screen.getByText('Saved'))
    press(screen.getByTestId('connection-indicator'))
    expect(onOpenChange).not.toHaveBeenCalled()
    press(document.body)
    expect(onOpenChange).toHaveBeenCalledWith(false)
})
