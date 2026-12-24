// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PreviewModal, type PreviewModalProps } from '@tinycld/core/client/file-viewer/PreviewModal'
import type {
    FilePreviewSource,
    PreviewContribution,
    PreviewProps,
} from '@tinycld/core/client/file-viewer/types'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { useState } from 'react'
import { Text } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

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

it('shows a file of a share, below no provider of a user', async () => {
    const source = { ...fileOf('', 'image/png'), displayName: 'a.png', url: 'https://files.test/a' }
    show({ isVisible: true, source })
    const picture = await screen.findByRole('img', { name: 'a.png' })
    expect(picture.getAttribute('src')).toBe(source.url)
    fireEvent.error(picture)
    expect(screen.getByRole('alert').textContent).toBe('Could not show this file.')
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2)
})
