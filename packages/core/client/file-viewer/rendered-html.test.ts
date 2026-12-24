// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from '@testing-library/react'
// Each test imports it again, as a new runtime. This one takes the first transform of all its modules out of the first test.
import '@tinycld/core/client/file-viewer/rendered-html'
import type { FilePreviewSource, PreviewContribution } from '@tinycld/core/client/file-viewer/types'
import { createQueryClient } from '@tinycld/core/client/internal/lib/query-client'
import type { Db } from '@tinycld/core/client/lib/data'
import type { ServerRequest } from '@tinycld/core/client/lib/server-fetch'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from '../../../../tests/element'

const given = vi.hoisted(() => ({ entries: [] as unknown[] }))

vi.mock('ferrobase:packages', () => ({
    packages: [],
    slot: (name: string) => (name === 'core.previews' ? given.entries : []),
}))

const STUB = 'application/x-stub'
const source: FilePreviewSource = {
    fileId: 'f1',
    displayName: 'Doc',
    mimeType: STUB,
    size: 0,
    record: { collection: 'docs', id: 'r1' },
}

const page = (html = '<section></section>', etag = '"abc"') =>
    new Response(html, { headers: { ETag: etag, 'Content-Type': 'text/html' } })
const notModified = () => new Response(null, { status: 304 })

/** Answers the requests in order, and then always with the last one. */
function serverOf(...answers: (() => Response)[]) {
    const asked: { path: string; headers: Record<string, string> }[] = []
    const serverFetch = async (path: string, request: ServerRequest = {}) => {
        const headers = [...new Headers(request.headers)].map(([name, value]) => [
            name.toLowerCase(),
            value,
        ])
        asked.push({ path, headers: Object.fromEntries(headers) })
        const answer = answers.length > 1 ? answers.shift() : answers[0]
        return (answer ?? page)()
    }
    return { asked, serverFetch }
}

const entryOf = (contribution: PreviewContribution) => ({
    slot: 'core.previews',
    package: 'cogs',
    load: vi.fn(async () => ({ default: contribution })),
})

const address = ({ record }: FilePreviewSource, options: Record<string, string>) =>
    `/api/pkg/cogs/render/${record?.id}?${new URLSearchParams(options)}`

/** The registry starts empty, as in a new runtime, with these entries in the slot. */
async function start(...entries: unknown[]) {
    given.entries = entries
    vi.resetModules()
    return {
        ...(await import('@tinycld/core/client/file-viewer/rendered-html')),
        ...(await import('@tinycld/core/client/lib/data-context')),
    }
}

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

describe('fetchRenderedHtml', () => {
    it('asks the address that a package gives in the slot', async () => {
        const { fetchRenderedHtml } = await start(entryOf({ renderedHtml: { [STUB]: address } }))
        const { asked, serverFetch } = serverOf()
        const answer = await fetchRenderedHtml(serverFetch, source)
        expect(answer).toEqual({ html: '<section></section>', etag: '"abc"' })
        expect(asked).toEqual([
            { path: '/api/pkg/cogs/render/r1?', headers: { accept: 'text/html' } },
        ])
    })

    it('asks the address of a call, and the one of the slot wins over it', async () => {
        const entry = entryOf({ renderedHtml: { [STUB]: address } })
        const { fetchRenderedHtml, registerRenderedHtml } = await start(entry)
        registerRenderedHtml('Text/X-Other; a=b', () => '/api/pkg/cogs/other')
        registerRenderedHtml(STUB, () => '/api/pkg/cogs/old')
        const { asked, serverFetch } = serverOf()
        await fetchRenderedHtml(serverFetch, { ...source, mimeType: 'text/x-other' })
        await fetchRenderedHtml(serverFetch, source)
        const paths = asked.map(({ path }) => path)
        expect(paths).toEqual(['/api/pkg/cogs/other', '/api/pkg/cogs/render/r1?'])
    })

    it('gives the options to the package', async () => {
        const { fetchRenderedHtml, registerRenderedHtml } = await start()
        registerRenderedHtml(STUB, address)
        const { asked, serverFetch } = serverOf()
        await fetchRenderedHtml(serverFetch, source, { part: 'a b', images: 'embed' })
        expect(asked[0].path).toBe('/api/pkg/cogs/render/r1?part=a+b&images=embed')
    })

    it.each([
        'https://x.test/a',
        '//x.test/a',
        'api/a',
        '/\\x.test',
    ])('refuses the address %s, which would get the token of the user', async wrong => {
        const { fetchRenderedHtml, registerRenderedHtml } = await start()
        registerRenderedHtml(STUB, () => wrong)
        const { asked, serverFetch } = serverOf()
        await expect(fetchRenderedHtml(serverFetch, source)).rejects.toThrow('no path')
        expect(asked).toEqual([])
    })

    it('gives the known document for a 304', async () => {
        const { fetchRenderedHtml, registerRenderedHtml } = await start()
        registerRenderedHtml(STUB, address)
        const { asked, serverFetch } = serverOf(notModified)
        const known = { html: '<p>known</p>', etag: '"prev"' }
        expect(await fetchRenderedHtml(serverFetch, source, {}, known)).toEqual(known)
        expect(asked[0].headers['if-none-match']).toBe('"prev"')
    })

    it('asks again with no tag after a 304 for a document that it does not have', async () => {
        const { fetchRenderedHtml, registerRenderedHtml } = await start()
        registerRenderedHtml(STUB, address)
        const { asked, serverFetch } = serverOf(notModified, page)
        expect((await fetchRenderedHtml(serverFetch, source)).html).toBe('<section></section>')
        expect(asked).toHaveLength(2)
        expect(asked[1].headers).not.toHaveProperty('if-none-match')

        const always = serverOf(notModified)
        await expect(fetchRenderedHtml(always.serverFetch, source)).rejects.toThrow()
        expect(always.asked).toHaveLength(2)
    })

    it('rejects with the text of the server', async () => {
        const { fetchRenderedHtml, registerRenderedHtml } = await start()
        registerRenderedHtml(STUB, address)
        const refusal = { error: { code: 'too_large', message: 'The file is too large.' } }
        const { serverFetch } = serverOf(() => Response.json(refusal, { status: 413 }))
        await expect(fetchRenderedHtml(serverFetch, source)).rejects.toThrow(
            'The file is too large.'
        )
    })

    it('rejects for a type that nobody gives', async () => {
        const { fetchRenderedHtml } = await start()
        const { asked, serverFetch } = serverOf()
        const asking = fetchRenderedHtml(serverFetch, source)
        await expect(asking).rejects.toThrow('no renderer for application/x-stub')
        expect(asked).toEqual([])
    })
})

describe('useRenderedHtml', () => {
    async function show(answers: (() => Response)[], entries: unknown[] = []) {
        const { registerRenderedHtml, useRenderedHtml, DbProvider } = await start(...entries)
        if (entries.length === 0) registerRenderedHtml(STUB, address)
        const { asked, serverFetch } = serverOf(...answers)
        const queryClient = createQueryClient()
        // The hook reads no record, so the context has no connection
        const db = {
            userId: 'u1',
            queryClient,
            context: {},
            fetch: serverFetch,
        } as unknown as Db
        interface Props {
            source?: FilePreviewSource
            options?: Record<string, string>
        }
        const initialProps: Props = { source, options: { b: '2', a: '1' } }
        const view = renderHook((props: Props) => useRenderedHtml(props.source, props.options), {
            initialProps,
            wrapper: ({ children }: { children: ReactNode }) => h(DbProvider, { db }, children),
        })
        return { ...view, asked, queryClient }
    }

    it('loads until the packages gave their parts, and asks one time', async () => {
        const entry = entryOf({ renderedHtml: { [STUB]: address } })
        const { result, asked, rerender } = await show([page], [entry])
        expect(result.current.isLoading).toBe(true)
        expect(asked).toEqual([])
        await waitFor(() => expect(result.current.data?.html).toBe('<section></section>'))
        expect(result.current.isLoading).toBe(false)
        // A new object, and another order
        rerender({ source: { ...source }, options: { a: '1', b: '2' } })
        await new Promise(resolve => setTimeout(resolve, 5))
        expect(asked).toHaveLength(1)
    })

    it('has the user, the file, the options and the address in the key', async () => {
        const { queryClient, rerender, asked, result } = await show([page])
        await waitFor(() => expect(result.current.isLoading).toBe(false))
        const queries = queryClient.getQueryCache().getAll()
        const path = '/api/pkg/cogs/render/r1?a=1&b=2'
        const options = [
            ['a', '1'],
            ['b', '2'],
        ]
        const key = ['core.rendered-html', 'u1', 'f1', options, path]
        expect(queries.map(({ queryKey }) => queryKey)).toEqual([key])
        rerender({ source, options: { a: '2', b: '2' } })
        rerender({ source: { ...source, fileId: 'f2' }, options: { a: '2', b: '2' } })
        await waitFor(() => expect(asked).toHaveLength(3))
    })

    it('keeps the document after a 304', async () => {
        const { result, asked, queryClient } = await show([() => page('<p>v1</p>'), notModified])
        await waitFor(() => expect(result.current.data?.html).toBe('<p>v1</p>'))
        await queryClient.refetchQueries({ queryKey: ['core.rendered-html'] })
        expect(asked).toHaveLength(2)
        expect(asked[1].headers['if-none-match']).toBe('"abc"')
        expect(result.current.data).toEqual({ html: '<p>v1</p>', etag: '"abc"' })
    })

    it('gives the error at once for a type that nobody gives', async () => {
        const { result, rerender } = await show([page])
        rerender({ source: { ...source, mimeType: 'text/x-none' } })
        await waitFor(() => expect(result.current.error?.message).toContain('no renderer for'))
        expect(result.current.isLoading).toBe(false)
    })

    it('gives the error of an address function that throws', async () => {
        const broken = () => {
            throw new Error('the file has no record')
        }
        const entry = entryOf({ renderedHtml: { [STUB]: broken } })
        const { result, asked } = await show([page], [entry])
        await waitFor(() => expect(result.current.error?.message).toBe('the file has no record'))
        expect(result.current.isLoading).toBe(false)
        expect(asked).toEqual([])
    })

    it('waits for a source', async () => {
        const { result, rerender, asked } = await show([page])
        await waitFor(() => expect(asked).toHaveLength(1))
        rerender({ source: undefined })
        expect(result.current).toMatchObject({ data: undefined, isLoading: false })
        expect(asked).toHaveLength(1)
    })
})
