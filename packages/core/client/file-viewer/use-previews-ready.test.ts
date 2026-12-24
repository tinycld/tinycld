// @vitest-environment happy-dom

import { cleanup, render, waitFor } from '@testing-library/react'
import type { PreviewContribution } from '@tinycld/core/client/file-viewer/types'
import { Box } from 'lucide-react-native'
import { Text } from 'react-native'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface Entry {
    slot: string
    package: string
    load: () => Promise<{ default: PreviewContribution }>
}

const given = vi.hoisted(() => ({ entries: [] as unknown[] }))

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => (name === 'core.previews' ? given.entries : []),
}))

const source = { fileId: 'f1', displayName: 'a.csv', mimeType: 'text/csv', size: 1 }

const viewer = (text: string) => async () => ({
    default: () => h(Text, null, text),
})

/** What the fictional package `name` gives. */
const entryOf = (name: string, contribution: PreviewContribution) => ({
    slot: 'core.previews',
    package: name,
    load: vi.fn(async () => ({ default: contribution })),
})

/** The registry starts empty, as in a new runtime, with these entries in the slot. */
async function start(...entries: Entry[]) {
    given.entries = entries
    vi.resetModules()
    const { usePreviewsReady } = await import('@tinycld/core/client/file-viewer/use-previews-ready')
    const registry = await import('@tinycld/core/client/file-viewer/registry')
    const actions = await import('@tinycld/core/client/file-viewer/preview-action-registry')
    const { loadGivenPreviews } = await import(
        '@tinycld/core/client/internal/file-viewer/given-previews'
    )

    function Place({ mimeType }: { mimeType: string }) {
        if (!usePreviewsReady()) return h(Text, null, 'waits')
        const { preview: Preview } = registry.getPreviewEntry(mimeType)
        return h(Preview, { source: { ...source, mimeType }, onClose: () => {} })
    }
    const show = (mimeType = 'text/csv') => render(h(Place, { mimeType }))
    return { ...registry, ...actions, loadGivenPreviews, show }
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

it('waits for the entries, and then shows the viewer of the package', async () => {
    const cogs = entryOf('cogs', { previews: { 'text/csv': { load: viewer('cogs') } } })
    const { container } = (await start(cogs)).show()
    expect(container.textContent).toBe('waits')
    await waitFor(() => expect(container.textContent).toBe('cogs'))
})

it('does not wait when no package gives an entry', async () => {
    const { container } = (await start()).show()
    expect(container.textContent).toContain('a.csv')
})

it('loads a viewer only for a file of its type, and each entry one time', async () => {
    const load = vi.fn(viewer('cogs'))
    const cogs = entryOf('cogs', { previews: { 'text/csv': { load } } })
    const { show } = await start(cogs)
    const other = show('application/x-other')
    await waitFor(() => expect(other.container.textContent).toContain('a.csv'))
    expect(load).not.toHaveBeenCalled()
    const first = show()
    await waitFor(() => expect(first.container.textContent).toBe('cogs'))
    expect(cogs.load).toHaveBeenCalledTimes(1)
})

it('takes the last entry of a type in the order of the slot, not in the order of the answers', async () => {
    let answer = () => {}
    const slow = entryOf('cogs', { previews: { 'text/csv': { load: viewer('cogs') } } })
    const contribution = await slow.load()
    slow.load.mockImplementation(
        () =>
            new Promise(resolve => {
                answer = () => resolve(contribution)
            })
    )
    const last = entryOf('widgets', { previews: { 'text/csv': { load: viewer('widgets') } } })
    const { container } = (await start(slow, last)).show()
    await waitFor(() => expect(last.load).toHaveBeenCalled())
    answer()
    await waitFor(() => expect(container.textContent).toBe('widgets'))
})

it('gives the actions and the share editors of a package, and the CSS of a type', async () => {
    const action = () => ({ id: 'cogs.open', icon: Box, label: 'Open', onPress: () => {} })
    const cogs = entryOf('cogs', {
        previews: { 'text/csv': { load: viewer('cogs'), htmlCss: 'p {}' } },
        shareEditors: { 'text/csv': { load: async () => ({ default: () => null }) } },
        actions: { 'cogs.open': action },
    })
    const { show, getPreviewActionFactories, getShareEditor, getPreviewEntry } = await start(cogs)
    const { container } = show()
    await waitFor(() => expect(container.textContent).toBe('cogs'))
    expect(getPreviewActionFactories()).toEqual([action])
    expect(getShareEditor('text/csv')).toBeDefined()
    expect(getPreviewEntry('text/csv').htmlCss).toBe('p {}')
})

it('leaves the others when an entry does not load, reports it, and loads it again later', async () => {
    const failure = new Error('no file')
    const broken = entryOf('cogs', { previews: { 'text/csv': { load: viewer('cogs') } } })
    broken.load.mockRejectedValueOnce(failure)
    const other = entryOf('widgets', { previews: { 'text/x-log': { load: viewer('widgets') } } })
    const { show, loadGivenPreviews } = await start(broken, other)
    const first = show('text/x-log')
    await waitFor(() => expect(first.container.textContent).toBe('widgets'))
    const extra = { slot: 'core.previews', package: 'cogs' }
    expect(console.error).toHaveBeenCalledWith('[core.slot]', failure, extra)

    show('text/x-log')
    // The load that this preview started, or another one with nothing to do
    await loadGivenPreviews()
    const again = show()
    await waitFor(() => expect(again.container.textContent).toBe('cogs'))
    expect(broken.load).toHaveBeenCalledTimes(2)
    expect(other.load).toHaveBeenCalledTimes(1)
})
