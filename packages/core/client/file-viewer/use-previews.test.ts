// @vitest-environment happy-dom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { PreviewAction, PreviewContribution } from '@tinycld/core/client/file-viewer/types'
import { Box } from 'lucide-react-native'
import { useState } from 'react'
import { Platform, Text } from 'react-native'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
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

const csvOf = (name: string) => entryOf(name, { previews: { 'text/csv': { load: viewer(name) } } })

/** Holds the first load of `entry` until the call of the result. */
function holdFirstLoad(entry: ReturnType<typeof entryOf>) {
    const load = entry.load.getMockImplementation()
    let answer = () => {}
    entry.load.mockImplementationOnce(
        () =>
            new Promise((resolve, reject) => {
                answer = () => void load?.().then(resolve, reject)
            })
    )
    return () => answer()
}

/** The registry starts empty, as in a new runtime, with these entries in the slot. */
async function start(...entries: Entry[]) {
    given.entries = entries
    vi.resetModules()
    const { usePreviews } = await import('@tinycld/core/client/file-viewer/use-previews')
    const { PreviewActions } = await import(
        '@tinycld/core/client/internal/file-viewer/PreviewActions'
    )
    const { loadGivenPreviews, usePreviewsStore } = await import(
        '@tinycld/core/client/internal/file-viewer/previews-store'
    )

    function Place({ mimeType }: { mimeType: string }) {
        const previews = usePreviews()
        if (previews === null) return h(Text, null, 'waits')
        const { preview: Preview } = previews.previewFor(mimeType)
        return h(Preview, { source: { ...source, mimeType }, onClose: () => {} })
    }
    const show = (mimeType = 'text/csv') => render(h(Place, { mimeType }))
    const showActions = (mimeType = 'text/csv') =>
        render(h(PreviewActions, { source: { ...source, mimeType }, onClose: () => {} }))
    const previews = () => usePreviewsStore.getState().previews
    const { registerPreview } = await import('@tinycld/core/client/file-viewer/registry')
    const rendered = await import('@tinycld/core/client/file-viewer/rendered-html')
    return { loadGivenPreviews, previews, show, showActions, registerPreview, ...rendered }
}

const reportOf = (name: string) => {
    const extra = { slot: 'core.previews', package: name }
    const calls = vi.mocked(console.error).mock.calls
    return calls.filter(call => JSON.stringify(call[2]) === JSON.stringify(extra)).map(([, e]) => e)
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

it('waits for the entries, and then shows the viewer of the package', async () => {
    const { container } = (await start(csvOf('cogs'))).show()
    expect(container.textContent).toBe('waits')
    await waitFor(() => expect(container.textContent).toBe('cogs'))
})

it('does not wait when no package gives an entry', async () => {
    const { container } = (await start()).show('application/x-other')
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
    const [slow, last] = [csvOf('cogs'), csvOf('widgets')]
    const answer = holdFirstLoad(slow)
    const { container } = (await start(slow, last)).show()
    await waitFor(() => expect(last.load).toHaveBeenCalled())
    answer()
    await waitFor(() => expect(container.textContent).toBe('widgets'))
})

it('gives the share editors of a package, and the CSS of a type', async () => {
    const cogs = entryOf('cogs', {
        previews: { 'text/csv': { load: viewer('cogs'), htmlCss: 'p {}' } },
        shareEditors: { 'text/csv': { load: async () => ({ default: () => null }) } },
    })
    const { loadGivenPreviews, previews } = await start(cogs)
    await loadGivenPreviews()
    expect(previews().shareEditorFor('text/csv')).toBeDefined()
    expect(previews().previewFor('text/csv').htmlCss).toBe('p {}')
})

describe('a type with a document that the server makes', () => {
    const DOCUMENT = 'application/x-order'
    const DOCUMENT_AS_TYPED = 'Application/X-Order; charset=utf-8'
    const REASON =
        'This document cannot be shown on Android yet. Download it, or open it in a browser.'
    const address = () => '/api/pkg/cogs/render'
    const cogs = () =>
        entryOf('cogs', {
            previews: {
                [DOCUMENT]: { load: viewer('cogs'), htmlCss: 'p {}' },
                'text/csv': { load: viewer('csv') },
            },
            renderedHtml: { [DOCUMENT]: address },
        })
    const webOS = Platform.OS
    const setOS = async (os: typeof Platform.OS) => {
        // `start` loads the modules again, and this one with them
        const { Platform: platform } = await import('react-native')
        platform.OS = os
        onTestFinished(() => {
            platform.OS = webOS
        })
    }

    it.each(['web', 'ios'] as const)('has the viewer of the package on %s', async os => {
        const { show, loadGivenPreviews } = await start(cogs())
        await setOS(os)
        await loadGivenPreviews()
        const { container } = show(DOCUMENT)
        await waitFor(() => expect(container.textContent).toBe('cogs'))
    })

    it('has the card of core on Android, and the other types of the package stay', async () => {
        const { show, loadGivenPreviews } = await start(cogs())
        await setOS('android')
        await loadGivenPreviews()
        const { container, getByRole } = show(DOCUMENT_AS_TYPED)
        expect(container.textContent).toContain('a.csv')
        expect(container.textContent).toContain(REASON)
        expect(getByRole('button').textContent).toBe('Download')
        const csv = show()
        await waitFor(() => expect(csv.container.textContent).toBe('csv'))
        // A file that has no viewer on any platform
        expect(show('application/x-other').container.textContent).not.toContain(REASON)
    })

    it('gives no reason on Android when the document is only for a print', async () => {
        const { show, loadGivenPreviews } = await start(
            entryOf('cogs', { renderedHtml: { [DOCUMENT]: address } })
        )
        await setOS('android')
        await loadGivenPreviews()
        const { container } = show(DOCUMENT)
        expect(container.textContent).toContain('Download')
        expect(container.textContent).not.toContain(REASON)
    })

    it('keeps the CSS of the package on Android, for a print', async () => {
        const { previews, loadGivenPreviews } = await start(cogs())
        await setOS('android')
        await loadGivenPreviews()
        expect(previews().previewFor(DOCUMENT).htmlCss).toBe('p {}')
    })

    it('has the card on Android also when a module registers the viewer or the address, or a viewer for all', async () => {
        const { show, registerPreview, registerRenderedHtml } = await start()
        await setOS('android')
        registerRenderedHtml(DOCUMENT, address)
        for (const pattern of [DOCUMENT, 'application/*', '*']) {
            registerPreview(pattern, { preview: () => h(Text, null, 'cogs') })
        }
        expect(show(DOCUMENT).container.textContent).toContain('Download')
        expect(show('application/x-other').container.textContent).toBe('cogs')
    })

    it('still gives the document to a print on Android', async () => {
        const { fetchRenderedHtml } = await start(cogs())
        await setOS('android')
        const serverFetch = vi.fn(async () => new Response('<p>an order</p>'))
        const { html } = await fetchRenderedHtml(serverFetch, { ...source, mimeType: DOCUMENT })
        expect(html).toBe('<p>an order</p>')
    })
})

it('leaves the others when an entry does not load, reports it, and loads it again later', async () => {
    const failure = new Error('no file')
    const broken = csvOf('cogs')
    broken.load.mockRejectedValueOnce(failure)
    const other = entryOf('widgets', { previews: { 'text/x-log': { load: viewer('widgets') } } })
    const { show, loadGivenPreviews } = await start(broken, other)
    const first = show('text/x-log')
    await waitFor(() => expect(first.container.textContent).toBe('widgets'))
    expect(reportOf('cogs')).toEqual([failure])

    show('text/x-log')
    // The load that this preview started, or another one with nothing to do
    await loadGivenPreviews()
    const again = show()
    await waitFor(() => expect(again.container.textContent).toBe('cogs'))
    expect(broken.load).toHaveBeenCalledTimes(2)
    expect(other.load).toHaveBeenCalledTimes(1)
})

it.each([
    ['null', null],
    ['a text', 'text/csv'],
    ['no function to load', { previews: { 'text/csv': { load: 'CsvPreview' } } }],
    ['null for a viewer', { previews: { 'text/csv': null } }],
    ['an action that is no hook', { actions: { 'cogs.open': {} } }],
])('leaves the others when the default export of an entry has a wrong shape: %s', async (_, wrong) => {
    const broken = entryOf('cogs', wrong as unknown as PreviewContribution)
    const { container } = (await start(broken, csvOf('widgets'))).show()
    await waitFor(() => expect(container.textContent).toBe('widgets'))
    expect(reportOf('cogs')).toEqual([expect.any(Error)])
})

it('keeps the order of the slot after a second try', async () => {
    const [first, last] = [csvOf('cogs'), csvOf('widgets')]
    first.load.mockRejectedValueOnce(new Error('no file'))
    const { show, loadGivenPreviews } = await start(first, last)
    await loadGivenPreviews()
    await loadGivenPreviews()
    expect(first.load).toHaveBeenCalledTimes(2)
    const { container } = show()
    await waitFor(() => expect(container.textContent).toBe('widgets'))
})

it('waits 10 s for an entry, and still takes an answer that comes later', async () => {
    const [slow, other] = [csvOf('cogs'), csvOf('widgets')]
    const answer = holdFirstLoad(slow)
    const { loadGivenPreviews, previews, show } = await start(other, slow)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const load = loadGivenPreviews()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(reportOf('cogs')).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await load
    vi.useRealTimers()
    expect(reportOf('cogs')).toEqual([expect.any(Error)])
    expect(vi.mocked(console.error)).toHaveBeenCalledTimes(1)

    const before = previews().previewFor('text/csv')
    answer()
    await waitFor(() => expect(previews().previewFor('text/csv')).not.toBe(before))
    const { container } = show()
    await waitFor(() => expect(container.textContent).toBe('cogs'))
    expect(slow.load).toHaveBeenCalledTimes(1)
})

it('takes only the first answer of an entry that loads two times', async () => {
    const slow = csvOf('cogs')
    const answer = holdFirstLoad(slow)
    const { loadGivenPreviews, previews } = await start(slow)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const load = loadGivenPreviews()
    await vi.advanceTimersByTimeAsync(10_000)
    await load
    vi.useRealTimers()
    await loadGivenPreviews()
    expect(slow.load).toHaveBeenCalledTimes(2)
    const first = previews().previewFor('text/csv')
    answer()
    await new Promise(setImmediate)
    expect(previews().previewFor('text/csv')).toBe(first)
})

it('does not report a slow second load when the first one answered', async () => {
    const slow = csvOf('cogs')
    const answer = holdFirstLoad(slow)
    const { loadGivenPreviews } = await start(slow)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const first = loadGivenPreviews()
    await vi.advanceTimersByTimeAsync(10_000)
    await first
    expect(reportOf('cogs')).toHaveLength(1)

    holdFirstLoad(slow)
    const second = loadGivenPreviews()
    answer()
    await vi.advanceTimersByTimeAsync(10_000)
    await second
    expect(slow.load).toHaveBeenCalledTimes(2)
    expect(reportOf('cogs')).toHaveLength(1)
})

/** An action as a hook with a state, so that a call in another order breaks it. */
const actionOf = (id: string, more: Partial<PreviewAction> = {}) =>
    function useAction(): PreviewAction {
        const [label] = useState(`Open in ${id}`)
        return { id, icon: Box, label, onPress: () => {}, ...more }
    }

it('calls the actions of the packages itself, also when one more comes later', async () => {
    const onPress = vi.fn()
    const isApplicable = vi.fn(({ mimeType }) => mimeType === 'text/csv')
    const cogs = entryOf('cogs', { actions: { 'cogs.open': actionOf('cogs') } })
    cogs.load.mockRejectedValueOnce(new Error('no file'))
    const widgets = entryOf('widgets', {
        actions: { 'widgets.open': actionOf('widgets', { onPress, isApplicable }) },
    })
    const { showActions, loadGivenPreviews } = await start(cogs, widgets)
    const { container, findByLabelText } = showActions('Text/CSV; charset=utf-8')
    expect(container.innerHTML).toBe('')
    await loadGivenPreviews()
    fireEvent.click(await findByLabelText('Open in widgets'))
    expect(onPress.mock.calls[0][0]).toMatchObject({ fileId: 'f1', mimeType: 'text/csv' })

    await loadGivenPreviews()
    await findByLabelText('Open in cogs')
    const buttons = [...container.querySelectorAll('[aria-label]')]
    const names = buttons.map(button => button.getAttribute('aria-label'))
    expect(names).toEqual(['Open in cogs', 'Open in widgets'])
})

it('leaves the other actions when one throws, and shows none that is not for the file', async () => {
    const broken = () => {
        throw new Error('no user')
    }
    const cogs = entryOf('cogs', {
        actions: {
            'cogs.broken': broken,
            'cogs.other': actionOf('other', { isApplicable: () => false }),
            'cogs.open': actionOf('cogs'),
        },
    })
    const { showActions, loadGivenPreviews } = await start(cogs)
    await loadGivenPreviews()
    const { container } = showActions()
    expect(container.querySelectorAll('[aria-label]')).toHaveLength(1)
    expect(container.querySelector('[aria-label="Open in cogs"]')).not.toBeNull()
})
