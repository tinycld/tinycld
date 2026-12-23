// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { act, cleanup, waitFor } from '@testing-library/react'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import type { ServerFetch } from '@tinycld/core/client/lib/server-fetch'
import { useApiSearch } from '@tinycld/core/client/lib/use-api-search'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

// The order of the answers, which a spec cannot hold still

interface Hit {
    id: string
}
interface HeldRequest {
    path: string
    signal: AbortSignal | null | undefined
    answer: (response: Response) => void
}

const NOTHING = { results: [], total: 0, isSearching: false, error: null }
const options = {
    endpoint: '/api/widgets/search',
    extractResults: (response: unknown) => (response as { items: Hit[] }).items,
    extractTotal: (response: unknown) => (response as { total: number }).total,
    debounceMs: 0,
}

let server: TestServer
let opened: Db
/** The user's `Db`, whose requests wait for the answer of the test. */
let db: Db
let requests: HeldRequest[]

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

beforeEach(async () => {
    const { id, token } = await server.signIn({ role: 'member' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    opened = openDb({ url: server.url, auth }, id)
    requests = []
    const fetch: ServerFetch = (path, init) =>
        new Promise(answer => requests.push({ path, signal: init?.signal, answer }))
    db = { ...opened, fetch }
})

afterEach(() => {
    vi.useRealTimers()
    cleanup()
    opened.close()
    vi.restoreAllMocks()
})

const found = (...ids: string[]) =>
    Response.json({ items: ids.map(id => ({ id })), total: ids.length + 10 })

const renderSearch = (query: string, more: Partial<Parameters<typeof useApiSearch<Hit>>[1]> = {}) =>
    renderLiveHook(
        (props: { query: string }) => useApiSearch<Hit>(props.query, { ...options, ...more }),
        { db, initialProps: { query } }
    )

const answerNext = (response: Response) => act(async () => requests.at(-1)?.answer(response))

test('gives the results and the total of the route', async () => {
    const { result } = renderSearch('a & b')
    expect(result.current).toEqual({ ...NOTHING, isSearching: true })
    expect(requests.map(({ path }) => path)).toEqual(['/api/widgets/search?q=a+%26+b'])
    await answerNext(found('1', '2'))
    await waitFor(() =>
        expect(result.current).toEqual({
            ...NOTHING,
            results: [{ id: '1' }, { id: '2' }],
            total: 12,
        })
    )
})

test('sends the parameters of the caller', () => {
    renderSearch('plan', { buildQueryParams: query => ({ text: query, folder: 'f1' }) })
    expect(requests.map(({ path }) => path)).toEqual(['/api/widgets/search?text=plan&folder=f1'])
})

test('a short text sends nothing', () => {
    const { result } = renderSearch('a')
    expect(requests).toHaveLength(0)
    expect(result.current).toEqual(NOTHING)
})

test('the answer to an old text does not replace the new one', async () => {
    const { result, rerender } = renderSearch('pla')
    rerender({ query: 'plan' })
    await waitFor(() => expect(requests).toHaveLength(2))
    expect(requests[0]?.signal?.aborted).toBe(true)
    await answerNext(found('new'))
    await act(async () => requests[0]?.answer(found('old')))
    await waitFor(() => expect(result.current.results).toEqual([{ id: 'new' }]))
})

test('texts that change fast send one request, for the last one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    // Undefined is the wait of the hook itself, 300 ms
    const { rerender } = renderSearch('', { debounceMs: undefined })
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
    for (const query of ['pl', 'pla', 'plan']) {
        rerender({ query })
        await pass(299)
    }
    expect(requests).toHaveLength(0)
    await pass(1)
    expect(requests.map(({ path }) => path)).toEqual(['/api/widgets/search?q=plan'])
})

test.each([
    ['the results', { items: null, total: 0 }],
    ['the total', { items: [], total: null }],
])('an answer with a wrong form of %s is an error, and not a crash', async (_name, answer) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    let renders = 0
    const { result } = renderLiveHook(
        () => {
            renders++
            // New functions at each render, as most callers have them
            return useApiSearch<Hit>('plan', {
                ...options,
                extractResults: response => (response as { items: Hit[] }).items.map(hit => hit),
                extractTotal: response => (response as { total: { count: number } }).total.count,
            })
        },
        { db }
    )
    await answerNext(Response.json(answer))
    await waitFor(() => expect(result.current).toEqual({ ...NOTHING, error: 'Search failed' }))
    expect(requests).toHaveLength(1)
    expect(renders).toBeLessThan(10)
    expect(logged).toHaveBeenCalledTimes(1)
})

test('an answer with no list is an error for a caller that only casts it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderSearch('plan')
    await answerNext(Response.json({}))
    await waitFor(() => expect(result.current).toEqual({ ...NOTHING, error: 'Search failed' }))
})

test('an error of the route is a text, and there is no second request', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderSearch('plan')
    const error = { code: 'rejected', message: 'The text is too long.' }
    await answerNext(Response.json({ error }, { status: 400 }))
    await waitFor(() => expect(result.current.error).toBe('The text is too long.'))
    expect(result.current).toMatchObject({ results: [], total: 0, isSearching: false })
    expect(requests).toHaveLength(1)
    expect(logged).toHaveBeenCalledTimes(1)
})

test.each([
    [500, 'Search failed'],
    [502, 'The server could not be reached.'],
])('a page of a proxy with the status %i gives a general text', async (status, text) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderSearch('plan')
    await answerNext(new Response('<html></html>', { status }))
    await waitFor(() => expect(result.current.error).toBe(text))
})
