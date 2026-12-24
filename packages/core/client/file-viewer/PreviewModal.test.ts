// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PreviewModal, type PreviewModalProps } from '@tinycld/core/client/file-viewer/PreviewModal'
import type {
    FilePreviewSource,
    PreviewContribution,
    PreviewProps,
} from '@tinycld/core/client/file-viewer/types'
import { ShortcutsProvider } from '@tinycld/core/client/internal/lib/shortcuts/provider.web'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { Box } from 'lucide-react-native'
import { useFocusEffect } from 'one'
import { useState } from 'react'
import { Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { h } from '../../../../tests/element'
import { useFocusEffect as useFocusEffectOfTest } from '../../../../tests/focus-effect'

// The first load of the entry fails, so that a later one gives a viewer while a file is open
const given = vi.hoisted(() => {
    const load = vi.fn<() => Promise<{ default: unknown }>>()
    return { load, entries: [{ slot: 'core.previews', package: 'cogs', load }] }
})

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => (name === 'core.previews' ? given.entries : []),
}))

/** A viewer that shows for which file it was mounted. */
function MountedFor({ source }: PreviewProps) {
    const [name] = useState(source.displayName)
    return h(Text, null, `viewer of ${name}`)
}

const contribution: PreviewContribution = {
    previews: { 'application/x-cog': { load: async () => ({ default: MountedFor }) } },
}

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    given.load.mockResolvedValue({ default: contribution })
})
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const fileOf = (name: string, mimeType = 'application/x-cog'): FilePreviewSource => ({
    fileId: name,
    displayName: name,
    mimeType,
    size: 1,
})

function show(first: Partial<PreviewModalProps>) {
    const page = (props: Partial<PreviewModalProps>) =>
        h(
            GestureHandlerRootView,
            null,
            h(
                OverlayProvider,
                null,
                h('button', null, 'Open'),
                h(PreviewModal, { isVisible: false, source: null, onClose: () => {}, ...props })
            )
        )
    const view = render(page(first))
    return { ...view, update: (props: Partial<PreviewModalProps>) => view.rerender(page(props)) }
}

const dialog = () => screen.queryByTestId('file-preview-modal')

// This one is first: the entry loads one time for all tests of the file
it('keeps the open viewer when the entry of a package loads late, and gives it to the next file', async () => {
    given.load.mockRejectedValueOnce(new Error('no file'))
    const { update } = show({ isVisible: true, source: fileOf('a') })
    // The card of core
    await waitFor(() => expect(dialog()?.textContent).toContain('application/x-cog'))

    const { loadGivenPreviews } = await import(
        '@tinycld/core/client/internal/file-viewer/previews-store'
    )
    await act(() => loadGivenPreviews())
    expect(given.load).toHaveBeenCalledTimes(2)
    expect(dialog()?.textContent).toContain('application/x-cog')
    update({ isVisible: true, source: fileOf('b') })
    await waitFor(() => expect(dialog()?.textContent).toContain('viewer of b'))
})

it('mounts the viewer again for another file, and not for the same one', async () => {
    const { update } = show({ isVisible: true, source: fileOf('a') })
    await waitFor(() => expect(dialog()?.textContent).toContain('viewer of a'))
    update({ isVisible: true, source: { ...fileOf('a'), displayName: 'new name' } })
    expect(dialog()?.textContent).toContain('viewer of a')
    update({ isVisible: true, source: fileOf('b') })
    await waitFor(() => expect(dialog()?.textContent).toContain('viewer of b'))
})

it('takes the viewer of the new type when the type of the open file changes', async () => {
    const { update } = show({ isVisible: true, source: fileOf('a') })
    await waitFor(() => expect(dialog()?.textContent).toContain('viewer of a'))
    const sameType = fileOf('a', 'Application/X-Cog; version=2')
    update({ isVisible: true, source: { ...sameType, displayName: 'new name' } })
    expect(dialog()?.textContent).toContain('viewer of a')
    update({ isVisible: true, source: fileOf('a', 'application/x-other') })
    await waitFor(() => expect(dialog()?.textContent).toContain('application/x-other'))
})

it('goes away with no error when the list of files gets empty', async () => {
    const { update } = show({ isVisible: true, source: fileOf('a') })
    await waitFor(() => expect(dialog()).not.toBeNull())
    update({ isVisible: true, source: null })
    expect(dialog()).toBeNull()
    update({ isVisible: true, source: fileOf('b') })
    await waitFor(() => expect(dialog()?.textContent).toContain('viewer of b'))
})

it.each([
    ['a close', { isVisible: false, source: fileOf('a') }],
    ['an empty list', { isVisible: false, source: null }],
])('gives the focus back to the button that opened it after %s', async (_, closed) => {
    const { update } = show({})
    const opener = screen.getByText('Open')
    opener.focus()
    update({ isVisible: true, source: fileOf('a') })
    await waitFor(() => expect(dialog()?.contains(document.activeElement)).toBe(true))
    update(closed)
    await waitFor(() => expect(document.activeElement).toBe(opener))
})

it('leaves the arrow keys to an open menu, and takes them again after it', async () => {
    const onNext = vi.fn()
    const actions = ['One', 'Two', 'Three', 'Four', 'Five'].map(id => ({
        id,
        icon: Box,
        label: id,
        onPress: () => {},
    }))
    // The page has the focus, so the dialog gets its shortcut scope
    vi.mocked(useFocusEffect).mockImplementation(useFocusEffectOfTest)
    onTestFinished(() => void vi.mocked(useFocusEffect).mockReset())
    render(h(ShortcutsProvider))
    show({ isVisible: true, source: fileOf('a'), onNext, actions })
    const more = await screen.findByLabelText('More actions')
    const pressArrow = () => {
        const target = document.activeElement ?? document.body
        fireEvent.keyDown(target, { key: 'ArrowRight', code: 'ArrowRight' })
    }
    pressArrow()
    expect(onNext).toHaveBeenCalledTimes(1)

    fireEvent.click(more)
    expect(screen.getAllByRole('menuitem')).not.toHaveLength(0)
    pressArrow()
    expect(onNext).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('menuitem', { name: 'Five' }))
    expect(screen.queryByRole('menuitem')).toBeNull()
    pressArrow()
    expect(onNext).toHaveBeenCalledTimes(2)
})

it('shows a file of a share, below no provider of a user', async () => {
    const source = { ...fileOf('', 'image/png'), displayName: 'a.png', url: 'https://files.test/a' }
    show({ isVisible: true, source })
    const picture = await screen.findByRole('img', { name: 'a.png' })
    expect(picture.getAttribute('src')).toBe(source.url)
    fireEvent.error(picture)
    expect(screen.getByRole('alert').textContent).toBe('Could not show this file.')
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2)
})
