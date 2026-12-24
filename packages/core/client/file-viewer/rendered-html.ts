import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { FilePreviewSource, RenderedHtmlAddress } from '@tinycld/core/client/file-viewer/types'
import {
    loadGivenPreviews,
    registerParts,
    usePreviewsStore,
} from '@tinycld/core/client/internal/file-viewer/previews-store'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isUnreached } from '@tinycld/core/client/lib/errors'
import { refusalOf, type ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { plainMimeType } from '@tinycld/core/shared/internal/lib/mime-type'
import { useEffect } from 'react'

/** A document that the server made of a file. */
export interface RenderedHtml {
    /** A fragment, with no `<html>` and no `<body>`. `HtmlSurface` shows it. */
    html: string
    /** The `ETag` of the answer. With it, the server can answer that nothing changed. */
    etag?: string
}

/** What a package can say of a document: a part of it, or how its images come. Core does not read them. */
export type RenderOptions = Record<string, string>

/**
 * Gives the address of the route that makes HTML of a file of this type. Call it at the top of a client module that
 * surely loads. A package gives it as `renderedHtml` in the slot `core.previews`, and an entry of the slot wins over this.
 */
export function registerRenderedHtml(mimeType: string, address: RenderedHtmlAddress): void {
    registerParts(({ renderedHtml }) => renderedHtml.set(plainMimeType(mimeType), address))
}

/** The path, or undefined when no package gives this type. */
function pathOf(source: FilePreviewSource, options: RenderOptions): string | undefined {
    return usePreviewsStore.getState().renderedHtmlFor(source.mimeType)?.(source, options)
}

/**
 * Asks the server for the HTML of a file, one time and with no cache, for example for a print. A component that shows the
 * document uses `useRenderedHtml`. `known` is the document of an earlier answer: it comes back when nothing changed.
 *
 *     const { html } = await fetchRenderedHtml(serverFetch, source, { images: 'embed' })
 */
export async function fetchRenderedHtml(
    serverFetch: ServerFetch,
    source: FilePreviewSource,
    options: RenderOptions = {},
    known?: RenderedHtml
): Promise<RenderedHtml> {
    // Always: an entry of the slot wins over a registered one, and a failed entry gets one more try. With all of them
    // there, it does nothing.
    await loadGivenPreviews()
    const path = pathOf(source, options)
    if (path === undefined) throw new Error(`no renderer for ${source.mimeType}`)
    // The request has the token of the user, so it must not go to another server
    if (!/^\/(?![/\\])/.test(path)) {
        throw new Error(`the renderer of ${source.mimeType} gave no path`)
    }

    const ask = (etag?: string) => {
        const headers: Record<string, string> = { Accept: 'text/html' }
        if (etag !== undefined) headers['If-None-Match'] = etag
        return serverFetch(path, { headers })
    }
    let response = await ask(known?.etag)
    if (response.status === 304) {
        if (known !== undefined) return known
        response = await ask()
    }
    if (!response.ok) throw await refusalOf(response, 'The document could not be shown.')
    return { html: await response.text(), etag: response.headers.get('ETag') ?? undefined }
}

/** Null when the function of the package throws. The query calls it again, and so gets the error for the screen. */
function pathForKey(
    address: RenderedHtmlAddress,
    source: FilePreviewSource,
    options: RenderOptions
) {
    try {
        return address(source, options)
    } catch {
        return null
    }
}

const byName = ([a]: [string, string], [b]: [string, string]) => (a < b ? -1 : 1)

/**
 * The HTML of a file for a component. Each user, file and set of options has one entry in the cache. With no `source` it
 * waits. It works only below `DataProvider`, so not on the page of a share.
 *
 *     const { data, error, isLoading } = useRenderedHtml(source)
 */
export function useRenderedHtml(
    source: FilePreviewSource | undefined,
    options: RenderOptions = {}
) {
    const db = useDb()
    if (db === null) throw new Error('useRenderedHtml needs a DataProvider above it')
    const queryClient = useQueryClient()
    const isReady = usePreviewsStore(state => state.isReady)
    const renderer = usePreviewsStore(state => source && state.renderedHtmlFor(source.mimeType))
    useEffect(() => {
        void loadGivenPreviews()
    }, [])

    // In one order, so that two objects with the same options are one entry
    const sorted = Object.entries(options).sort(byName)
    const path = source && renderer && pathForKey(renderer, source, Object.fromEntries(sorted))
    const queryKey = ['core.rendered-html', db.userId, source?.fileId, sorted, path ?? null]
    const isEnabled = isReady && source !== undefined
    const query = useQuery({
        queryKey,
        queryFn: () => {
            if (source === undefined) throw new Error('no source')
            const known = queryClient.getQueryData<RenderedHtml>(queryKey)
            return fetchRenderedHtml(db.fetch, source, Object.fromEntries(sorted), known)
        },
        enabled: isEnabled,
        // A refusal is the same at the next try
        retry: (failures, error) => failures < 2 && isUnreached(error),
        staleTime: 60_000,
    })
    return {
        data: query.data,
        error: query.error,
        refetch: query.refetch,
        /** Also while the packages load. Not `isLoading` of the query, which is false for a query that waits. */
        isLoading: source !== undefined && query.isPending,
    }
}
