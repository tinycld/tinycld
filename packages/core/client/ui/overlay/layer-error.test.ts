// @vitest-environment happy-dom
//
// A host is at the root of the app, above each error boundary. An error in a layer must go to the boundary around the place
// where the layer is declared, or it ends the whole app.
import { OverlayProvider as DrawerHost } from '@gluestack-ui/core/overlay/creator'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { OverlayErrorNotice } from '@tinycld/core/client/internal/components/OverlayErrorNotice'
import { RootErrorBoundary } from '@tinycld/core/client/internal/components/RootErrorBoundary'
import { ToastRenderer } from '@tinycld/core/client/internal/components/Toast'
import { type Toast, useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { Drawer, DrawerContent } from '@tinycld/core/client/ui/drawer'
import { OverlayHost, OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { Popover } from '@tinycld/core/client/ui/popover'
import { Sheet } from '@tinycld/core/client/ui/sheet'
import { Component, Fragment, type ReactElement, type ReactNode } from 'react'
import { Platform, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

const noop = () => {}
const anchor = { x: 1, y: 1 }

function Broken(): ReactNode {
    throw new Error('boom')
}

const content = h(Broken)
const inDialog = (children: ReactNode) =>
    h(Dialog, { isOpen: true, onClose: noop, title: 'Cog', presentation: 'dialog' }, children)
const sheet = h(Sheet, { isOpen: true, onClose: noop }, content)

const LAYERS = {
    'centered dialog': inDialog(content),
    'sheet of the frame': sheet,
    // It is in the root host
    'sheet above a dialog': h(Fragment, null, inDialog(null), sheet),
    drawer: h(Drawer, { isOpen: true, onClose: noop }, h(DrawerContent, null, content)),
    popover: h(
        Popover,
        { isOpen: true, onOpenChange: noop, anchor, presentation: 'popover' },
        content
    ),
} satisfies Record<string, ReactElement>
const ALL = Object.keys(LAYERS) as (keyof typeof LAYERS)[]

/** Shows its name in the place of the children when one of them throws. */
class Boundary extends Component<{ name: string; children: ReactNode }, { hasError: boolean }> {
    state = { hasError: false }
    static getDerivedStateFromError() {
        return { hasError: true }
    }
    render() {
        const { name, children } = this.props
        return this.state.hasError ? h(Text, { testID: name }, name) : children
    }
}

const webOS = Platform.OS

beforeEach(() => {
    // React writes each error that a boundary catches
    vi.spyOn(console, 'error').mockImplementation(noop)
})

afterEach(() => {
    cleanup()
    resetLayers()
    useToastStore.setState({ toasts: [] })
    vi.restoreAllMocks()
    Platform.OS = webOS
})

function renderApp(...children: ReactNode[]) {
    const page = h(Text, { testID: 'page' }, 'page')
    const frame = h(OverlayHost, { name: 'sheet' })
    const app = h(OverlayProvider, null, h(DrawerHost, null, page, frame, ...children))
    render(h(Boundary, { name: 'app-error' }, h(GestureHandlerRootView, null, app)))
}

describe.each(['web', 'ios', 'android'] as const)('on %s', os => {
    beforeEach(() => {
        setOS(os)
    })

    test.each(ALL)('an error in a %s stays in the boundary around it', name => {
        renderApp(h(Boundary, { name: 'layer-error' }, LAYERS[name]))
        expect(screen.queryByTestId('app-error')).toBeNull()
        expect(screen.getByTestId('page')).toBeTruthy()
        expect(screen.getByTestId('layer-error')).toBeTruthy()
    })

    test('an error in a message shows a notice, and the next try shows the messages again', async () => {
        const toast: Toast = {
            id: 'broken',
            variant: 'success',
            duration: 60_000,
            get title(): string {
                throw new Error('boom')
            },
        }
        renderApp(h(RootErrorBoundary, { view: OverlayErrorNotice, children: h(ToastRenderer) }))
        act(() => useToastStore.setState({ toasts: [toast] }))
        expect(screen.queryByTestId('app-error')).toBeNull()
        expect(screen.getByTestId('page')).toBeTruthy()
        expect(screen.queryByTestId('toast-stack')).toBeNull()

        act(() => useToastStore.setState({ toasts: [] }))
        fireEvent.click(screen.getByTestId('overlay-error-retry'))
        // On Android, a removed layer goes one frame later
        await act(() => new Promise<void>(done => requestAnimationFrame(() => done())))
        expect(screen.queryByTestId('overlay-error')).toBeNull()
        expect(screen.getByTestId('toast-stack')).toBeTruthy()
    })
})
