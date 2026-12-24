// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { type ChannelHandlers, FerrobaseError } from '@ferrobase/client'
import { act, cleanup, waitFor } from '@testing-library/react'
import { useUserPages } from '@tinycld/core/client/internal/components/settings/storage/use-user-pages'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { openDb } from '@tinycld/core/client/lib/data'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

// The order of the calls, the signals and the scroll to the end, which a spec cannot hold still. The screen has e2e tests.

type Page = Rpc['core.storageUseByUser']['result']

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

const user = (id: string, bytes = 5) => ({ id, name: id, email: null, disabled: false, bytes })

/** A page with these users, and with a next one after `next`. */
const pageOf = (ids: string[], next: string | null = null): Page => ({
    users: ids.map(id => user(id)),
    next: next === null ? null : { bytes: 5, name: next, id: next },
})

/** The hook with calls and signals that the test holds. */
async function open() {
    const { id, token } = await server.signIn({ role: 'owner' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const handlers: ChannelHandlers[] = []
    vi.spyOn(db.connection, 'channel').mockImplementation((_name, _key, given) => {
        handlers.push(given)
        return { close: vi.fn(), publish: async () => {} }
    })
    const calls: {
        after: string | undefined
        answer: (page: Page) => Promise<void>
        fail: (error: Error) => Promise<void>
    }[] = []
    vi.spyOn(db.connection, 'call').mockImplementation(
        (_name: string, args: unknown) =>
            new Promise((resolve, reject) => {
                const { after } = args as { after?: { id: string } }
                calls.push({
                    after: after?.id,
                    answer: page => act(async () => resolve(page)),
                    fail: error => act(async () => reject(error)),
                })
            })
    )
    const { result } = renderLiveHook(() => useUserPages(), { db })
    /** Waits for the next call that the test did not take yet. */
    let taken = 0
    async function nextCall() {
        const index = taken++
        await waitFor(() => expect(calls.length).toBeGreaterThan(index), { timeout: 60_000 })
        return calls[index] ?? expect.fail('no call')
    }
    return {
        calls,
        nextCall,
        result,
        ids: () => result.current.users.map(row => row.id),
        signal: () => handlers[0]?.onMessage({ data: null, from: null, at: 0 }),
        // It ends after the call, so the test does not wait for it
        loadMore: () => act(async () => void result.current.loadMore()),
    }
}

/** Longer than the time between two reads. A call that must not come has then come. */
const quiet = () => act(() => new Promise(resolve => setTimeout(resolve, 3_500)))

const refusal = (reason: string) =>
    new FerrobaseError('rejected', 'a text of the server', undefined, { reason })

/** The list with one page, after the call that the first total gives. */
async function openSettled(first: Page) {
    const list = await open()
    await (await list.nextCall()).answer(first)
    await (await list.nextCall()).answer(first)
    await waitFor(() => expect(list.result.current.isLoading).toBe(false))
    return list
}

test('the end of the list gives the next page one time, and the rows stay', async () => {
    const list = await openSettled(pageOf(['a', 'b'], 'b'))
    expect(list.result.current).toMatchObject({ isLoading: false, hasMore: true, problem: null })
    await list.loadMore()
    await list.loadMore()
    const second = await list.nextCall()
    expect(second.after).toBe('b')
    expect(list.ids()).toEqual(['a', 'b'])
    expect(list.result.current.isLoading).toBe(true)
    await second.answer(pageOf(['c']))
    await waitFor(() => expect(list.ids()).toEqual(['a', 'b', 'c']))
    expect(list.result.current).toMatchObject({ isLoading: false, hasMore: false })
    expect(list.calls).toHaveLength(3)
})

test('a change reads all open pages again, with the old rows until the end', async () => {
    const list = await openSettled(pageOf(['a', 'b'], 'b'))
    await list.loadMore()
    await (await list.nextCall()).answer(pageOf(['c', 'd'], 'd'))

    for (let count = 0; count < 100; count++) list.signal()
    const first = await list.nextCall()
    expect(first.after).toBeUndefined()
    await first.answer(pageOf(['b', 'x'], 'x'))
    expect(list.ids()).toEqual(['a', 'b', 'c', 'd'])
    const second = await list.nextCall()
    expect(second.after).toBe('x')
    await second.answer(pageOf(['c'], null))
    await waitFor(() => expect(list.ids()).toEqual(['b', 'x', 'c']))
    await quiet()
    expect(list.calls).toHaveLength(5)
})

test('the end of the list during a new read waits for it, and both arrive', async () => {
    const list = await openSettled(pageOf(['a'], 'a'))
    list.signal()
    const again = await list.nextCall()
    await list.loadMore()
    await quiet()
    expect(list.calls).toHaveLength(3)
    await again.answer(pageOf(['b'], 'b'))
    const more = await list.nextCall()
    expect(more.after).toBe('b')
    await more.answer(pageOf(['c']))
    await waitFor(() => expect(list.ids()).toEqual(['b', 'c']))
})

test('a change during the next page does not stop that page', async () => {
    const list = await openSettled(pageOf(['a'], 'a'))
    await list.loadMore()
    const more = await list.nextCall()
    list.signal()
    await more.answer(pageOf(['b']))
    await waitFor(() => expect(list.ids()).toEqual(['a', 'b']))
    expect((await list.nextCall()).after).toBeUndefined()
})

test('a next page that fails keeps the rows, and `retry` loads it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const list = await openSettled(pageOf(['a'], 'a'))
    await list.loadMore()
    // One more try, then the screen tells it
    await (await list.nextCall()).fail(refusal('not_allowed'))
    await (await list.nextCall()).fail(refusal('not_allowed'))
    await waitFor(() => expect(list.result.current.problem).toBe('next'))
    expect(list.ids()).toEqual(['a'])
    expect(list.result.current.isLoading).toBe(false)

    await act(async () => list.result.current.retry())
    const again = await list.nextCall()
    expect(again.after).toBe('a')
    await again.answer(pageOf(['b']))
    await waitFor(() => expect(list.ids()).toEqual(['a', 'b']))
    expect(list.result.current.problem).toBeNull()
})

test('too many users is a failure of its own, with no second try', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { calls, nextCall, result } = await open()
    // The first call, and the one that the first total gives
    await (await nextCall()).fail(refusal('too_many_users'))
    await (await nextCall()).fail(refusal('too_many_users'))
    await waitFor(() => expect(result.current.problem).toBe('tooMany'))
    await quiet()
    expect(calls).toHaveLength(2)
    expect(logged).not.toHaveBeenCalled()
})
