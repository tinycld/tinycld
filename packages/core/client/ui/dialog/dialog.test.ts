// @vitest-environment happy-dom

import { cleanup, fireEvent, render as renderBare } from '@testing-library/react'
import { useConnectivityStore } from '@tinycld/core/client/lib/stores/connectivity-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import type { ReactElement } from 'react'
import { Platform, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'
import { setOS } from '../../../../../tests/native-os'

// Every surface renders through the overlay host, which the app mounts once, below the root of the gestures.
const render = (ui: ReactElement) =>
    renderBare(h(GestureHandlerRootView, null, h(OverlayProvider, null, ui)))

const CLOSE_SELECTOR = '[role="dialog"] [aria-label="Close"]'
function closeButton(container: HTMLElement): Element {
    const button = container.querySelector(CLOSE_SELECTOR)
    if (!button) throw new Error('no close button rendered')
    return button
}

/**
 * The composite every feature dialog is built from. These cover the shape —
 * header, body, footer, and the close paths — rather than the overlay's
 * positioning, which the modal itself owns.
 */
describe('Dialog', () => {
    afterEach(cleanup)

    it('renders nothing while closed', () => {
        const { queryByText } = render(
            h(
                Dialog,
                { isOpen: false, onClose: () => {}, title: 'Hidden' },
                h(Dialog.Body, null, h(Text, null, 'never'))
            )
        )
        expect(queryByText('Hidden')).toBeNull()
        expect(queryByText('never')).toBeNull()
    })

    it('shows the title, description, body and footer buttons', () => {
        const onClose = vi.fn()
        const onSave = vi.fn()
        const { getByText, container } = render(
            h(
                Dialog,
                { isOpen: true, onClose, title: 'Board settings', description: 'Tune the board' },
                h(Dialog.Body, null, h(Text, null, 'fields')),
                h(
                    Dialog.Footer,
                    null,
                    h(Dialog.CancelButton, { onPress: onClose }),
                    h(Dialog.ActionButton, { label: 'Save', onPress: onSave })
                )
            )
        )
        expect(getByText('Board settings')).not.toBeNull()
        expect(getByText('Tune the board')).not.toBeNull()
        expect(getByText('fields')).not.toBeNull()

        fireEvent.click(getByText('Save'))
        expect(onSave).toHaveBeenCalledTimes(1)

        fireEvent.click(getByText('Cancel'))
        expect(onClose).toHaveBeenCalledTimes(1)

        fireEvent.click(closeButton(container))
        expect(onClose).toHaveBeenCalledTimes(2)
    })

    it('omits the close button when the dialog must be answered', () => {
        const { container } = render(
            h(
                Dialog,
                { isOpen: true, onClose: () => {}, title: 'Delete?', hasCloseButton: false },
                h(
                    Dialog.Footer,
                    null,
                    h(Dialog.ActionButton, {
                        label: 'Delete',
                        onPress: () => {},
                        isDestructive: true,
                    })
                )
            )
        )
        expect(container.querySelector(CLOSE_SELECTOR)).toBeNull()
    })

    it('does not fire a disabled action', () => {
        const onSave = vi.fn()
        const { getByText } = render(
            h(
                Dialog,
                { isOpen: true, onClose: () => {}, title: 'Form' },
                h(
                    Dialog.Footer,
                    null,
                    h(Dialog.ActionButton, { label: 'Save', onPress: onSave, isDisabled: true })
                )
            )
        )
        fireEvent.click(getByText('Save'))
        expect(onSave).not.toHaveBeenCalled()
    })
})

describe('Dialog.ActionButton with requiresServer', () => {
    beforeEach(() => useConnectivityStore.setState({ isOnline: true, isServerReachable: true }))
    afterEach(cleanup)

    function renderSave(onSave: () => void, requiresServer: boolean) {
        return render(
            h(
                Dialog,
                { isOpen: true, onClose: () => {}, title: 'Form' },
                h(
                    Dialog.Footer,
                    null,
                    h(Dialog.ActionButton, { label: 'Save', onPress: onSave, requiresServer })
                )
            )
        )
    }

    it('saves while the server is reachable', () => {
        const onSave = vi.fn()
        const { getByText, queryByText } = renderSave(onSave, true)
        fireEvent.click(getByText('Save'))
        expect(onSave).toHaveBeenCalledTimes(1)
        expect(queryByText(/can't be saved/)).toBeNull()
    })

    it('blocks the save and says why while offline', () => {
        useConnectivityStore.setState({ isOnline: false })
        const onSave = vi.fn()
        const { getByText } = renderSave(onSave, true)
        expect(getByText("You're offline — changes can't be saved right now")).not.toBeNull()
        fireEvent.click(getByText('Save'))
        expect(onSave).not.toHaveBeenCalled()
    })

    it('blocks the save while the server is unreachable', () => {
        useConnectivityStore.setState({ isServerReachable: false })
        const onSave = vi.fn()
        const { getByText } = renderSave(onSave, true)
        fireEvent.click(getByText('Save'))
        expect(onSave).not.toHaveBeenCalled()
    })

    it('leaves an action that does not need the server alone', () => {
        useConnectivityStore.setState({ isOnline: false })
        const onSave = vi.fn()
        const { getByText, queryByText } = renderSave(onSave, false)
        fireEvent.click(getByText('Save'))
        expect(onSave).toHaveBeenCalledTimes(1)
        expect(queryByText(/can't be saved/)).toBeNull()
    })
})

// On native the Sheet draws its content in an overlay host, so the footer learns it is in
// a sheet only from a provider inside that content.
describe('Dialog.Footer in a sheet on native', () => {
    const webOS = Platform.OS
    afterEach(() => {
        Platform.OS = webOS
        cleanup()
    })

    it('draws the sheet footer, which clears the home indicator', () => {
        setOS('ios')
        const { getByText } = render(
            h(
                Dialog,
                { isOpen: true, onClose: () => {}, title: 'Sheet', presentation: 'sheet' },
                h(Dialog.Footer, null, h(Text, null, 'footer-content'))
            )
        )
        const footer = getByText('footer-content').parentElement
        expect(footer?.getAttribute('class')).toContain('pt-3')
        expect(footer?.getAttribute('class')).not.toContain('py-3')
    })
})
