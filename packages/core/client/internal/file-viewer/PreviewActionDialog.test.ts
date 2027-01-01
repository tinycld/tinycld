// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PreviewModal, type PreviewModalProps } from '@tinycld/core/client/file-viewer/PreviewModal'
import type {
    FilePreviewSource,
    PreviewAction,
    PreviewContribution,
} from '@tinycld/core/client/file-viewer/types'
import { ShortcutsProvider } from '@tinycld/core/client/internal/lib/shortcuts/provider.web'
import { useWindowSizeStore } from '@tinycld/core/client/lib/stores/window-size-store'
import { Dialog } from '@tinycld/core/client/ui/dialog'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Box } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../tests/element'

const given = vi.hoisted(() => {
    const load = vi.fn<() => Promise<{ default: unknown }>>()
    return { load, entries: [{ slot: 'core.previews', package: 'cogs', load }] }
})

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => (name === 'core.previews' ? given.entries : []),
}))

type DialogProps = Parameters<NonNullable<PreviewAction['dialog']>>[0]

/** A dialog with a hook and a state of its own. */
function Ask({ file, onClose }: DialogProps) {
    const [count, setCount] = useState(0)
    return h(
        Dialog,
        { isOpen: true, onClose, title: 'Ask', testID: 'ask' },
        h(Text, null, `about ${file.displayName} (${file.mimeType})`),
        h(
            Pressable,
            { accessibilityRole: 'button', onPress: () => setCount(count + 1) },
            h(Text, null, `count ${count}`)
        )
    )
}

function Other({ onClose }: DialogProps) {
    const [first] = useState('other')
    const [second] = useState('dialog')
    return h(Dialog, { isOpen: true, onClose, title: `${first} ${second}` }, null)
}

function Broken(): never {
    throw new Error('broken dialog')
}

const contribution: PreviewContribution = {
    actions: {
        // A new function in each render of the preview: the open dialog must not mount again
        'cogs.ask': () => ({
            id: 'ask',
            icon: Box,
            label: 'Ask',
            dialog: props => h(Ask, props),
        }),
        'cogs.break': () => ({ id: 'break', icon: Box, label: 'Break', dialog: Broken }),
        'cogs.other': () => ({
            id: 'other',
            icon: Box,
            label: 'Other',
            isApplicable: ({ displayName }) => displayName !== 'plain',
            dialog: Other,
        }),
    },
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    given.load.mockResolvedValue({ default: contribution })
    act(() => useWindowSizeStore.getState().setSize(1400, 844))
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const fileOf = (name: string): FilePreviewSource => ({
    fileId: name,
    displayName: name,
    mimeType: 'Application/X-Cog',
    size: 1,
})

function show(first: Partial<PreviewModalProps> = {}) {
    const onClose = vi.fn()
    const page = (props: Partial<PreviewModalProps>) =>
        h(
            GestureHandlerRootView,
            null,
            h(
                ShortcutsProvider,
                null,
                h(
                    OverlayProvider,
                    null,
                    h(PreviewModal, {
                        isVisible: true,
                        source: fileOf('a'),
                        onClose,
                        ...props,
                    })
                )
            )
        )
    const view = render(page(first))
    return {
        onClose,
        update: (props: Partial<PreviewModalProps>) => view.rerender(page(props)),
    }
}

const button = (name: string) => screen.findByRole('button', { name })
const ask = () => screen.queryByTestId('ask')
const press = async (name: string) => {
    const target = await button(name)
    act(() => target.focus())
    fireEvent.click(target)
    return target
}
const escapeKey = () =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

it('opens the dialog of an action, and Escape closes it first and then the preview', async () => {
    const { onClose } = show()
    const opener = await press('Ask')
    expect(ask()?.textContent).toContain('about a (application/x-cog)')
    await waitFor(() => expect(ask()?.contains(document.activeElement)).toBe(true))
    // A state of the dialog stays when the preview renders again
    fireEvent.click(await button('count 0'))
    expect(ask()?.textContent).toContain('count 1')

    escapeKey()
    expect(ask()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    await waitFor(() => expect(document.activeElement).toBe(opener))
    escapeKey()
    expect(onClose).toHaveBeenCalledTimes(1)
})

it('closes the dialog when the file changes, and does not open it on the way back', async () => {
    const { update } = show()
    await press('Ask')
    update({ source: { ...fileOf('a'), displayName: 'new name' } })
    expect(ask()?.textContent).toContain('about new name')
    update({ source: fileOf('b') })
    expect(ask()).toBeNull()
    update({ source: fileOf('a') })
    expect(ask()).toBeNull()
})

it('closes the dialog with the preview', async () => {
    const { update } = show()
    await press('Ask')
    expect(ask()).not.toBeNull()
    update({ isVisible: false })
    expect(ask()).toBeNull()
    update({ isVisible: true })
    await button('Ask')
    expect(ask()).toBeNull()
})

it('closes the dialog when its action goes away', async () => {
    const { update } = show()
    await press('Other')
    expect(screen.queryByRole('dialog', { name: 'other dialog' })).not.toBeNull()
    update({ source: { ...fileOf('a'), displayName: 'plain' } })
    expect(screen.queryByRole('dialog', { name: 'other dialog' })).toBeNull()
    update({ source: fileOf('a') })
    await button('Other')
    expect(screen.queryByRole('dialog', { name: 'other dialog' })).toBeNull()
})

it('keeps the preview when a dialog throws, reports it, and opens the next one', async () => {
    const { onClose } = show()
    await press('Break')
    await press('Break')
    expect(screen.queryByTestId('file-preview-modal')).not.toBeNull()
    const reports = vi.mocked(console.error).mock.calls.flat().map(String)
    expect(reports.filter(line => line.includes('broken dialog')).length).toBeGreaterThan(1)
    await press('Ask')
    expect(ask()).not.toBeNull()
    expect(onClose).not.toHaveBeenCalled()
})

it('opens the dialog from the menu, and gives the focus back to the button of the menu', async () => {
    act(() => useWindowSizeStore.getState().setSize(390, 844))
    show()
    const more = await press('More actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Break' }))
    await press('More actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Other' }))
    expect(screen.queryByRole('dialog', { name: 'other dialog' })).not.toBeNull()
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull())
    escapeKey()
    await waitFor(() => expect(document.activeElement).toBe(more))
})
