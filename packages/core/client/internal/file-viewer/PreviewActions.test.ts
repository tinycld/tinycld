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
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const source = { fileId: 'f1', displayName: 'a.csv', mimeType: 'text/csv', size: 1 }

type Button = Extract<PreviewAction, { onPress: object }>

const actionOf = (id: string, more: Partial<Button> = {}): PreviewAction => ({
    id,
    icon: Box,
    label: id,
    onPress: () => {},
    ...more,
})

afterEach(cleanup)

function show(width: number, actions: PreviewAction[]) {
    setWidth(width)
    // In a dialog, as in the viewer: the page itself is inert while the sheet of the menu is open
    const viewerWith = (shown: PreviewAction[], other: React.ReactNode = null) => {
        const props = { source, onClose: () => {}, onNext: () => {}, actions: shown }
        const viewer = h(
            Dialog,
            {
                isOpen: true,
                onClose: () => {},
                title: 'a.csv',
                header: null,
                presentation: 'dialog',
            },
            other,
            h(PreviewToolbar, props)
        )
        return h(GestureHandlerRootView, null, h(OverlayProvider, null, viewer))
    }
    const { rerender } = render(viewerWith(actions))
    return (next: PreviewAction[], other?: React.ReactNode) => rerender(viewerWith(next, other))
}

const setWidth = (width: number) => act(() => useWindowSizeStore.getState().setSize(width, 844))
const focused = () => document.activeElement?.getAttribute('aria-label')
const openMenu = () => fireEvent.click(screen.getByLabelText('More actions'))
const row = (name: string) => screen.getByRole('menuitem', { name })
const sheet = () => screen.getByRole('dialog', { name: 'More actions' })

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
    openMenu()
    act(() => row('Three').focus())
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

const namesOf = (count: number) => ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].slice(0, count)
const actionsOf = (count: number) => namesOf(count).map(name => actionOf(name))

it('has the focus in a sheet with a name on a phone, and gives it back also from the sheet itself', () => {
    show(390, actionsOf(4))
    openMenu()
    expect(sheet().contains(document.activeElement)).toBe(true)
    // As after a press on the handle
    act(() => sheet().focus())
    setWidth(1400)
    expect(focused()).toBe('One')
})

it('gives the focus to the first action when the menu of a wide screen goes away', () => {
    const update = show(1400, actionsOf(5))
    openMenu()
    act(() => row('Five').focus())
    expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull()
    update(actionsOf(4))
    expect(focused()).toBe('One')
})

it('keeps the focus in the open menu when the row that has it goes away', () => {
    show(390, actionsOf(5))
    openMenu()
    act(() => row('Two').focus())
    setWidth(844)
    expect(screen.queryByRole('menuitem', { name: 'Two' })).toBeNull()
    expect(sheet().contains(document.activeElement)).toBe(true)
    cleanup()

    const update = show(1400, actionsOf(6))
    openMenu()
    act(() => row('Six').focus())
    update(actionsOf(5))
    expect(document.activeElement).toBe(row('Four'))
})

it('never takes the focus from a field that comes when the menu goes away', () => {
    const update = show(1400, actionsOf(5))
    openMenu()
    act(() => row('Five').focus())
    const took: unknown[] = []
    const note = ({ target }: FocusEvent) =>
        took.push((target as Element).getAttribute('aria-label'))
    document.addEventListener('focusin', note)
    onTestFinished(() => document.removeEventListener('focusin', note))
    update(actionsOf(4), h('input', { autoFocus: true, 'aria-label': 'New name' }))
    expect(took).toEqual(['New name'])
    expect(focused()).toBe('New name')
})

it('leaves the focus alone after a menu that closed', () => {
    const update = show(1400, actionsOf(5))
    openMenu()
    act(() => row('Five').focus())
    fireEvent.keyDown(row('Five'), { key: 'Escape' })
    expect(screen.queryByRole('menuitem')).toBeNull()
    act(() => (document.activeElement as HTMLElement).blur())
    update(actionsOf(6))
    expect(document.activeElement).toBe(document.body)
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
