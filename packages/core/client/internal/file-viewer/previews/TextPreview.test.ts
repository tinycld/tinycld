// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, waitFor } from '@testing-library/react'
import type { FilePreviewSource, PreviewProps } from '@tinycld/core/client/file-viewer/types'
import { DOCUMENT_HELD_BACK } from '@tinycld/core/client/internal/file-viewer/document-hold'
import { heldBackPreview } from '@tinycld/core/client/internal/file-viewer/previews/held-back-previews'
import { TextPreview } from '@tinycld/core/client/internal/file-viewer/previews/TextPreview'
import type { ComponentType, ReactElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../../../tests/element'

afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})

/** A shared file: its record is not known, so `fileId` is empty. */
const shared = (name: string, size = 10): FilePreviewSource => ({
    fileId: '',
    displayName: name,
    mimeType: 'text/plain',
    size,
    url: `https://files.test/share/${name}`,
})

const preview = (source: FilePreviewSource, viewer: ComponentType<PreviewProps> = TextPreview) =>
    h(viewer, { key: source.displayName, source, onClose: () => {} })

/** Below a query client with no user, as on the page of a share. */
function show(...previews: ReactElement[]) {
    const client = new QueryClient()
    const page = (children: ReactElement[]) => h(QueryClientProvider, { client }, ...children)
    const view = render(page(previews))
    return { ...view, client, showNext: (next: ReactElement) => view.rerender(page([next])) }
}

const answerWithAddress = () =>
    vi.stubGlobal('fetch', async (url: string) => new Response(`text of ${url.split('/').at(-1)}`))

it('keeps the texts of two shared files apart, also when one takes the place of the other', async () => {
    answerWithAddress()
    const { container, client, showNext } = show(preview(shared('a')), preview(shared('b')))
    await waitFor(() => {
        expect(container.textContent).toContain('text of a')
        expect(container.textContent).toContain('text of b')
    })
    const keys = client.getQueryCache().getAll()
    // Who has the address can read the file
    expect(JSON.stringify(keys.map(({ queryKey }) => queryKey))).not.toContain('files.test')

    showNext(preview(shared('c')))
    await waitFor(() => expect(container.textContent).toBe('text of c'))
})

/** A server with no ranges, whose answer cannot stop. */
function answerWithAll() {
    const readAll = vi.fn()
    const answer = { ok: true, status: 200, headers: new Headers(), body: null }
    vi.stubGlobal('fetch', async () => ({ ...answer, arrayBuffer: readAll }))
    return readAll
}

it('shows the card for a large file of a server with no ranges, when it cannot stop the answer', async () => {
    const readAll = answerWithAll()
    const { findByRole, container } = show(preview(shared('large.txt', 50_000_000)))
    await findByRole('button', { name: 'Download' })
    expect(container.textContent).toContain('large.txt')
    expect(container.textContent).not.toContain('Android')
    expect(readAll).not.toHaveBeenCalled()
})

it('gives the reason on that card when it is in the place of a document that is held back', async () => {
    answerWithAll()
    const { findByText } = show(
        preview(shared('large.txt', 50_000_000), heldBackPreview(TextPreview))
    )
    await findByText(DOCUMENT_HELD_BACK)
})
