// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { registerPreviewAction } from '@tinycld/core/client/file-viewer/preview-action-registry'
import type { PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { PreviewToolbar } from '@tinycld/core/client/internal/file-viewer/PreviewToolbar'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Box } from 'lucide-react-native'
import { useEffect, useState } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const source = { fileId: 'f1', displayName: 'a.csv', mimeType: 'text/csv', size: 1 }

const actionOf = (id: string, more: Partial<PreviewAction> = {}): PreviewAction => ({
    id,
    icon: Box,
    label: id,
    onPress: () => {},
    ...more,
})

afterEach(cleanup)

function show(width: number, actions: PreviewAction[]) {
    act(() => useWindowSizeStore.getState().setSize(width, 844))
    const props = { source, onClose: () => {}, onNext: () => {}, actions }
    // In a dialog, as in the viewer: the page itself is inert while the sheet of the menu is open
    const viewer = h(
        Dialog,
        { isOpen: true, onClose: () => {}, title: 'a.csv', header: null, presentation: 'dialog' },
        h(PreviewToolbar, props)
    )
    return render(h(GestureHandlerRootView, null, h(OverlayProvider, null, viewer)))
}

const buttons = () =>
    within(screen.getByRole('dialog'))
        .getAllByRole('button')
        .map(button => button.getAttribute('aria-label'))

it('puts what does not fit on a phone in a menu, and keeps the other buttons', () => {
    show(390, [actionOf('One'), actionOf('Two')])
    expect(buttons()).toEqual([
        'Previous file',
        'Next file',
        'One',
        'Two',
        'Download',
        'Close preview',
    ])
    cleanup()
    const onPress = vi.fn()
    const hidden = actionOf('Hidden', { isApplicable: () => false })
    show(390, [hidden, actionOf('One'), actionOf('Two', { onPress }), actionOf('Three')])
    expect(buttons()).toEqual([
        'Previous file',
        'Next file',
        'One',
        'More actions',
        'Download',
        'Close preview',
    ])
    fireEvent.click(screen.getByLabelText('More actions'))
    const rows = screen.getAllByRole('menuitem').map(row => row.textContent)
    expect(rows).toEqual(['Two', 'Three'])
    fireEvent.click(screen.getByText('Two'))
    expect(onPress).toHaveBeenCalledTimes(1)
    expect(onPress.mock.calls[0][0]).toMatchObject({ fileId: 'f1' })
})

it('gives the focus to the first action that works when the menu with the focus goes away', () => {
    show(390, [actionOf('One', { isPending: true }), actionOf('Two'), actionOf('Three')])
    const focused = () => document.activeElement?.getAttribute('aria-label')
    const setWidth = (width: number) => act(() => useWindowSizeStore.getState().setSize(width, 844))
    fireEvent.click(screen.getByLabelText('More actions'))
    act(() => screen.getByRole('menuitem', { name: 'Three' }).focus())
    setWidth(1400)
    expect(focused()).toBe('Two')

    setWidth(390)
    act(() => screen.getByLabelText('More actions').focus())
    setWidth(1400)
    expect(focused()).toBe('Two')

    // The focus of another button stays
    setWidth(390)
    act(() => screen.getByLabelText('Download').focus())
    setWidth(1400)
    expect(focused()).toBe('Download')
})

it('runs the hook of each action one time, also for an action in the menu', () => {
    const mounted = vi.fn()
    let setPending = (_: boolean) => {}
    registerPreviewAction('cogs.count', () => {
        const [isPending, set] = useState(false)
        setPending = set
        useEffect(() => {
            mounted()
        }, [])
        return actionOf('Count', { isPending })
    })
    show(390, [actionOf('One'), actionOf('Two')])
    expect(mounted).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByLabelText('More actions'))
    const row = () => screen.getByRole('menuitem', { name: 'Count' })
    expect(row().getAttribute('aria-disabled')).not.toBe('true')
    // The state of the hook goes to the open menu
    act(() => setPending(true))
    expect(row().getAttribute('aria-disabled')).toBe('true')
    act(() => useWindowSizeStore.getState().setSize(1400, 844))
    expect(screen.getByRole('button', { name: 'Count' })).not.toBeNull()
    expect(mounted).toHaveBeenCalledTimes(1)
})
