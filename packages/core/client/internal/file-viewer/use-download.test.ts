// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { useDownload } from '@tinycld/core/client/internal/file-viewer/use-download'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

/** The signed-in user. A real one needs a server: `lib/data.test.ts` has the change of the user with it. */
const users = vi.hoisted(() => {
    const listeners = new Set<() => void>()
    let userId: string | null = null
    return {
        current: () => (userId === null ? null : { url: 'https://files.test', userId }),
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        change: (id: string) => {
            userId = id
            for (const listener of listeners) listener()
        },
    }
})

vi.mock('@tinycld/core/client/lib/data', async importOriginal => ({
    ...(await importOriginal<object>()),
    currentDb: users.current,
    subscribeDb: users.subscribe,
}))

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

/** A download that ends with the call of `end`. */
function heldDownload(name: string) {
    let end = () => {}
    const onDownload = vi.fn(
        () =>
            new Promise<void>(resolve => {
                end = resolve
            })
    )
    const view = renderHook(() => useDownload(fileOf(name), onDownload))
    return { ...view, onDownload, end: () => act(async () => end()) }
}

it('runs the download of the caller in the place of the one of core', async () => {
    const { result, onDownload, end } = heldDownload('d.txt')
    act(() => void result.current.download())
    act(() => void result.current.download())
    expect(onDownload).toHaveBeenCalledTimes(1)
    expect(result.current.isDownloading).toBe(true)
    await end()
    expect(result.current.isDownloading).toBe(false)
    expect(taken).toEqual([])
})

it('reports a download of the caller that rejects, and the button is free again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onDownload = async () => {
        throw new TypeError('no answer of https://files.test/secret.txt?sig=1')
    }
    const { result } = renderHook(() => useDownload(fileOf('secret.txt'), onDownload))
    await act(() => result.current.download())
    expect(result.current.isDownloading).toBe(false)
    expect(logged).toHaveBeenCalledTimes(1)
    const [context, error, extra] = logged.mock.calls[0]
    expect(context).toBe('[core.preview.download]')
    expect(error).toBeInstanceOf(Error)
    expect(extra).toEqual({ error: 'TypeError' })
    expect(`${error} ${error.stack} ${error.cause}`).not.toMatch(/files\.test|secret/)
})

it('knows no running download of the user before', async () => {
    const { result, end } = heldDownload('e.txt')
    act(() => users.change('first'))
    act(() => void result.current.download())
    expect(result.current.isDownloading).toBe(true)
    act(() => users.change('second'))
    expect(result.current.isDownloading).toBe(false)
    await end()
})
