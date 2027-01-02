// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PreviewModal, type PreviewModalProps } from '@tinycld/core/client/file-viewer/PreviewModal'
import type {
    FilePreviewSource,
    PreviewActionDialogProps,
    PreviewContribution,
} from '@tinycld/core/client/file-viewer/types'
import { ShortcutsProvider } from '@tinycld/core/client/internal/lib/shortcuts/provider.web'
import { log } from '@tinycld/core/client/lib/logger'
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

/** A dialog with a hook and a state of its own. */
function Ask({ file, onClose }: PreviewActionDialogProps) {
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

function Other({ onClose }: PreviewActionDialogProps) {
    const [first] = useState('other')
    const [second] = useState('dialog')
    return h(Dialog, { isOpen: true, onClose, title: `${first} ${second}` }, null)
}

// A flag and not a count: React renders a second time by itself after a throw
let isBroken = false
function Broken({ onClose }: PreviewActionDialogProps) {
    if (isBroken) throw new Error('broken dialog')
    return h(Dialog, { isOpen: true, onClose, title: 'mended' }, null)
}

const loadLate = vi.fn(async () => ({ default: Ask }))

const contribution: PreviewContribution = {
    actions: {
        // A new function in each render of the preview: the open dialog must not mount again
        'cogs.ask': () => ({
            id: 'ask',
            icon: Box,
            label: 'Ask',
            dialog: { load: async () => ({ default: props => h(Ask, props) }) },
        }),
        'cogs.break': () => ({
            id: 'break',
            icon: Box,
            label: 'Break',
            dialog: { load: async () => ({ default: Broken }) },
        }),
        'cogs.late': () => ({
            id: 'late',
            icon: Box,
            label: 'Late',
            isApplicable: ({ displayName }) => displayName === 'late',
            dialog: { load: loadLate },
        }),
        'cogs.other': () => ({
            id: 'other',
            icon: Box,
            label: 'Other',
            isApplicable: ({ displayName }) => displayName !== 'plain',
            dialog: { load: async () => ({ default: Other }) },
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
const shown = (name: string) => screen.findByRole('dialog', { name })
const opened = () => screen.findByTestId('ask')
const failure = async () => (await screen.findByRole('alert')).textContent
const reports = () =>
    vi.mocked(log.error).mock.calls.filter(([context]) => context === 'core.preview').length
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
    await opened()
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
    await opened()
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
    await opened()
    update({ isVisible: false })
    expect(ask()).toBeNull()
    update({ isVisible: true })
    await button('Ask')
    expect(ask()).toBeNull()
})

it('closes the dialog when its action goes away', async () => {
    const { update } = show()
    await press('Other')
    await shown('other dialog')
    update({ source: { ...fileOf('a'), displayName: 'plain' } })
    expect(screen.queryByRole('dialog', { name: 'other dialog' })).toBeNull()
    update({ source: fileOf('a') })
    await button('Other')
    expect(screen.queryByRole('dialog', { name: 'other dialog' })).toBeNull()
})

it('keeps the preview when a dialog throws, says so, and opens it at the next press', async () => {
    const report = vi.spyOn(log, 'error')
    isBroken = true
    const { onClose } = show()
    await press('Break')
    expect(await failure()).toBe('Could not open this.')
    expect(screen.queryByTestId('file-preview-modal')).not.toBeNull()
    expect(report).toHaveBeenCalledTimes(1)
    escapeKey()
    expect(screen.queryByRole('alert')).toBeNull()
    isBroken = false
    await press('Break')
    await shown('mended')
    expect(reports()).toBe(1)
    expect(onClose).not.toHaveBeenCalled()
})

it('loads a dialog again at the next press after a failed load', async () => {
    vi.spyOn(log, 'error')
    loadLate.mockClear().mockRejectedValueOnce(new Error('no file'))
    show({ source: fileOf('late') })
    await press('Late')
    expect(await failure()).toBe('Could not open this.')
    expect(reports()).toBe(1)
    fireEvent.click(await button('Close'))
    await press('Late')
    await opened()
    expect(loadLate).toHaveBeenCalledTimes(2)
    expect(reports()).toBe(1)
})

it('tries again from the failure of a dialog', async () => {
    vi.spyOn(log, 'error')
    loadLate.mockClear().mockRejectedValueOnce(new Error('no file'))
    show({ source: fileOf('late') })
    await press('Late')
    await press('Try again')
    await opened()
    expect(screen.queryByRole('alert')).toBeNull()
})

it('opens the dialog from the menu, and gives the focus back to the button of the menu', async () => {
    act(() => useWindowSizeStore.getState().setSize(390, 844))
    show()
    const more = await press('More actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Break' }))
    await press('More actions')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Other' }))
    await shown('other dialog')
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull())
    escapeKey()
    await waitFor(() => expect(document.activeElement).toBe(more))
})
