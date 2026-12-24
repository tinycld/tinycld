// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { PdfCanvasViewer } from '@tinycld/core/client/file-viewer/PdfCanvasViewer.web'
// Here, so that the first load of the module is before the test and not in it
import '@tinycld/core/client/internal/file-viewer/PdfPages'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

interface DocumentProps {
    file: string | Blob
    onLoadSuccess: (pdf: { numPages: number; getPage: () => Promise<never> }) => Promise<void>
}

const library = vi.hoisted(() => ({ documents: [] as unknown[], mounts: 0 }))

// The library draws on a canvas, which happy-dom does not have. The spec of the viewer has the real one.
vi.mock('react-pdf', () => ({
    pdfjs: { GlobalWorkerOptions: {} },
    PasswordResponses: {},
    Page: () => null,
    Document: (props: unknown) => {
        useState(() => {
            library.mounts += 1
        })
        library.documents.push(props)
        return null
    },
}))

// It adds a link, and happy-dom asks a server for the file
vi.mock('@tinycld/core/client/lib/use-web-styles', async importOriginal => ({
    ...(await importOriginal<object>()),
    useWebStylesheet: () => {},
}))

afterEach(cleanup)

const shown = () => library.documents.at(-1) as DocumentProps

it('starts again for another file, and a late answer of the old one changes nothing', async () => {
    const onFail = vi.fn()
    const viewer = (file: string | Blob) => h(PdfCanvasViewer, { file, onFail })
    const { rerender } = render(viewer('one.pdf'))
    await waitFor(() => expect(library.mounts).toBe(1))
    const old = shown()
    let refuse = () => {}
    const getPage = () =>
        new Promise<never>((_, reject) => {
            refuse = () => reject(new Error('the document is gone'))
        })
    const measured = old.onLoadSuccess({ numPages: 1, getPage })

    const [first, second] = [new Blob(['a']), new Blob(['b'])]
    for (const [index, file] of [first, second].entries()) {
        rerender(viewer(file))
        await waitFor(() => expect(shown().file).toBe(file))
        expect(library.mounts).toBe(index + 2)
    }
    // The same file stays
    rerender(viewer(second))
    expect(library.mounts).toBe(3)

    await act(async () => {
        refuse()
        await measured
    })
    expect(onFail).not.toHaveBeenCalled()
})
