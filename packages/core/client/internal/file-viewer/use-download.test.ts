// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { useDownload } from '@tinycld/core/client/internal/file-viewer/use-download'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const fileOf = (name: string) => ({
    fileId: '',
    displayName: name,
    mimeType: 'text/plain',
    size: 1,
    url: `https://files.test/${name}`,
})

/** The address of each download that the browser got. */
let taken: string[]

beforeEach(() => {
    taken = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement
    ) {
        taken.push(this.href)
    })
})
afterEach(() => void vi.restoreAllMocks())

const renderDownload = (name: string) =>
    renderHook(({ source }) => useDownload(source), { initialProps: { source: fileOf(name) } })

it('starts one download for two presses before the next render', async () => {
    const { result } = renderDownload('a.txt')
    await act(async () => {
        await Promise.all([result.current.download(), result.current.download()])
    })
    expect(taken).toEqual(['https://files.test/a.txt'])
    expect(result.current.isDownloading).toBe(false)
    await act(() => result.current.download())
    expect(taken).toHaveLength(2)
})

it('knows the running download by its file, in each place that shows the file', async () => {
    const card = renderDownload('b.txt')
    const toolbar = renderDownload('b.txt')
    let running = Promise.resolve()
    act(() => {
        running = card.result.current.download()
    })
    expect(toolbar.result.current.isDownloading).toBe(true)

    card.rerender({ source: fileOf('c.txt') })
    expect(card.result.current.isDownloading).toBe(false)
    await act(async () => {
        await Promise.all([card.result.current.download(), toolbar.result.current.download()])
        await running
    })
    expect(taken.sort()).toEqual(['https://files.test/b.txt', 'https://files.test/c.txt'])
    expect(toolbar.result.current.isDownloading).toBe(false)
})
