// @vitest-environment happy-dom

import { cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { Thumbnail } from '@tinycld/core/client/file-viewer/Thumbnail'
import type { FilePreviewSource } from '@tinycld/core/client/file-viewer/types'
import { useThumbnailUrl } from '@tinycld/core/client/file-viewer/use-thumbnail-url'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import type { Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import type { ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import type { ReactNode } from 'react'
import { afterEach, expect, it } from 'vitest'
import { h } from '../../../../tests/element'

const photo: FilePreviewSource = {
    fileId: 'big',
    displayName: 'a.png',
    mimeType: 'image/png',
    size: 1,
    thumbnailSize: '200x200',
}

afterEach(cleanup)

/** A user whose server signs each file. `asked` has the id of each request. */
function makeUser() {
    const asked: string[] = []
    const fetch: ServerFetch = async (_path, init) => {
        const [id] = JSON.parse(String(init?.body)).ids
        asked.push(id)
        const url = `https://files.test/api/files/${id}?exp=1&sig=${asked.length}`
        return Response.json({ urls: { [id]: url }, expiresAt: Date.now() + 60 * 60 * 1000 })
    }
    const db = {
        url: 'https://files.test',
        queryClient: createQueryClient(),
        context: {},
        isClosed: false,
        closed: new AbortController().signal,
        fetch,
    } as unknown as Db
    const wrapper = ({ children }: { children: ReactNode }) => h(DbProvider, { db }, children)
    return { asked, wrapper }
}

const pictureIn = (container: HTMLElement) => container.querySelector('img')

it('shows an icon for a shared file with no user, and asks for no address', () => {
    // No `DataProvider`, as on the page of a share: a hook that needs the user throws
    const { container } = render(h(Thumbnail, { source: { ...photo, url: 'https://x.test/s' } }))
    expect(container.querySelector('svg')).not.toBeNull()
    expect(pictureIn(container)).toBeNull()
})

it('shows the small picture, and the icon after one new address that fails too', async () => {
    const { asked, wrapper } = makeUser()
    const { container } = render(h(Thumbnail, { source: photo, size: 40 }), { wrapper })
    expect(container.querySelector('svg')).not.toBeNull()
    await waitFor(() => expect(pictureIn(container)?.src).toContain('/big'))
    expect(pictureIn(container)?.src).toContain('200x200')
    const first = pictureIn(container) as HTMLImageElement
    fireEvent.error(first)
    await waitFor(() => expect(pictureIn(container)?.src).toContain('sig=2'))
    fireEvent.error(pictureIn(container) as HTMLImageElement)
    await waitFor(() => expect(container.querySelector('svg')).not.toBeNull())
    expect(asked).toEqual(['big', 'big'])
})

it('gives another file its own element, and keeps the one of a file whose address is new', async () => {
    const { wrapper } = makeUser()
    const place = (fileId: string) => h(Thumbnail, { source: { ...photo, fileId } })
    const { container, rerender } = render(place('big'), { wrapper })
    const other = render(place('big'), { wrapper })
    await waitFor(() => expect(pictureIn(container)?.src).toContain('sig=1'))
    const first = pictureIn(container)
    // The address belongs to the file, so the failure in the other place renews it here too
    fireEvent.error(pictureIn(other.container) as HTMLImageElement)
    await waitFor(() => expect(pictureIn(container)?.src).toContain('sig=2'))
    expect(pictureIn(container)).toBe(first)

    // Its address is there already, so no icon shows between the two pictures
    const next = render(place('next'), { wrapper })
    await waitFor(() => expect(pictureIn(next.container)?.src).toContain('/next'))
    rerender(place('next'))
    expect(pictureIn(container)?.src).toContain('/next')
    expect(pictureIn(container)).not.toBe(first)
})

it('names the picture by the file and the size, and not by the address', async () => {
    const { wrapper } = makeUser()
    const nameOf = async (source: FilePreviewSource) => {
        const { result } = renderHook(() => useThumbnailUrl(source), { wrapper })
        await waitFor(() => expect(result.current.url).not.toBeNull())
        return result.current.cacheKey
    }
    expect(await nameOf(photo)).toBe('big 200x200')
    expect(await nameOf({ ...photo, thumbnailSize: '40x40' })).toBe('big 40x40')
    expect(await nameOf({ ...photo, thumbnailFileId: 'small' })).toBe('small')
})
