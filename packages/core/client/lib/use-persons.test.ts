// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { type ChannelHandlers, FerrobaseError } from '@ferrobase/client'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { type Person, usePersons } from '@tinycld/core/client/lib/use-persons'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

// The order of the calls and the signals, which a spec cannot hold still. The screens have e2e tests.

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

async function openAs(role: string): Promise<Db> {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    return db
}

const renderPersons = (db: Db) =>
    renderHook(() => usePersons(), {
        wrapper: ({ children }: { children: ReactNode }) =>
            createElement(DbProvider, { db }, children),
    })

test.each(['member', 'owner'])('a change of a user reaches the open list of a %s', async role => {
    // Before the list opens: each new user is a change too
    const manager = await server.signIn({ role: 'owner' })
    const { id } = await server.signIn({ role: 'member' })
    async function change(set: object) {
        const answer = await manager.fetch(`/api/auth/admin/users/${id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(set),
        })
        expect(answer.ok, await answer.text()).toBe(true)
    }

    const db = await openAs(role)
    const { result } = renderPersons(db)
    const person = () => result.current.persons.find(entry => entry.id === id)
    await waitFor(() => expect(person()).toMatchObject({ isGuest: false }))
    await change({ name: 'Ann Arbor' })
    await waitFor(() => expect(person()).toMatchObject({ name: 'Ann Arbor' }))
    // A member reads neither the role nor the state of another user in `users`
    await change({ role: 'guest' })
    await waitFor(() => expect(person()).toMatchObject({ isGuest: true }))
    await change({ disabled: true })
    await waitFor(() => expect(person()).toBeUndefined())
    await change({ disabled: false })
    await waitFor(() => expect(person()).toBeDefined())
})

/** The longest time that the hook collects signals, with a margin. */
const quiet = () => act(() => new Promise(resolve => setTimeout(resolve, 700)))

/** Holds the channel and the calls of `db`: the test gives the signals and the answers. */
function hold(db: Db) {
    const channels: { handlers: ChannelHandlers; close: () => void }[] = []
    vi.spyOn(db.connection, 'channel').mockImplementation((_name, _key, handlers) => {
        const channel = { handlers, close: vi.fn(), publish: async () => {} }
        channels.push(channel)
        return channel
    })
    const answers: { resolve: (persons: Person[]) => void; reject: (error: Error) => void }[] = []
    vi.spyOn(db.connection, 'call').mockImplementation(
        () => new Promise((resolve, reject) => answers.push({ resolve, reject }))
    )
    const signal = () => channels[0]?.handlers.onMessage({ data: null, from: null, at: 0 })
    return { channels, answers, signal }
}

const named = (name: string): Person[] => [{ id: '1', name, email: null, isGuest: false }]

describe('the calls', () => {
    test('100 signals at one time give one call', async () => {
        const db = await openAs('member')
        const { answers, signal } = hold(db)
        const { result } = renderPersons(db)
        expect(result.current).toMatchObject({ persons: [], isReady: false, isError: false })
        expect(answers).toHaveLength(1)
        await act(async () => answers[0]?.resolve(named('first')))
        await waitFor(() => expect(result.current.isReady).toBe(true))

        for (let count = 0; count < 100; count++) signal()
        await quiet()
        expect(answers).toHaveLength(2)
        // The old list stays until the answer comes
        expect(result.current).toMatchObject({ persons: named('first'), isReady: true })
        await act(async () => answers[1]?.resolve(named('second')))
        await waitFor(() => expect(result.current.persons).toEqual(named('second')))
        await quiet()
        expect(answers).toHaveLength(2)
    })

    test('a signal during a call gives one more call after it', async () => {
        const db = await openAs('member')
        const { answers, signal } = hold(db)
        const { result } = renderPersons(db)
        // During the first call, and then during a later one
        for (const [index, name] of ['first', 'second'].entries()) {
            signal()
            await quiet()
            signal()
            expect(answers).toHaveLength(index + 1)
            await act(async () => answers[index]?.resolve(named(name)))
            await waitFor(() => expect(result.current.persons).toEqual(named(name)))
            await waitFor(() => expect(answers).toHaveLength(index + 2))
        }
        await act(async () => answers[2]?.resolve(named('third')))
        await waitFor(() => expect(result.current.persons).toEqual(named('third')))
    })

    test('the start of the subscription, a reconnect and lost signals each give a call', async () => {
        const db = await openAs('member')
        const { answers, channels } = hold(db)
        renderPersons(db)
        await act(async () => answers[0]?.resolve(named('0')))
        const { onReady, onGap } = channels[0]?.handlers ?? {}
        const causes = [() => onReady?.(), () => onReady?.(), () => onGap?.(3)]
        for (const [index, cause] of causes.entries()) {
            cause()
            await waitFor(() => expect(answers).toHaveLength(index + 2))
            await act(async () => answers[index + 1]?.resolve(named(String(index + 1))))
        }
    })

    test('a call that failed does not wait for its next try when the connection is there', async () => {
        const db = await openAs('member')
        db.queryClient.setDefaultOptions({ queries: { retryDelay: 60_000 } })
        const { answers, channels } = hold(db)
        const { result } = renderPersons(db)
        await act(async () => answers[0]?.reject(new FerrobaseError('offline', 'No socket')))
        channels[0]?.handlers.onReady?.()
        await waitFor(() => expect(answers).toHaveLength(2))
        await act(async () => answers[1]?.resolve(named('first')))
        await waitFor(() => expect(result.current).toMatchObject({ isReady: true, isError: false }))
    })

    test('two pickers share one subscription and one call', async () => {
        const db = await openAs('member')
        const { answers, channels, signal } = hold(db)
        const first = renderPersons(db)
        const second = renderPersons(db)
        expect([channels.length, answers.length]).toEqual([1, 1])
        await act(async () => answers[0]?.resolve(named('first')))
        await waitFor(() => expect(second.result.current.persons).toEqual(named('first')))

        first.unmount()
        expect(channels[0]?.close).not.toHaveBeenCalled()
        signal()
        await waitFor(() => expect(answers).toHaveLength(2))
        await act(async () => answers[1]?.resolve(named('second')))
        await waitFor(() => expect(second.result.current.persons).toEqual(named('second')))

        signal()
        second.unmount()
        expect(channels[0]?.close).toHaveBeenCalledTimes(1)
        await quiet()
        expect(answers).toHaveLength(2)

        renderPersons(db)
        expect(channels).toHaveLength(2)
    })

    test('a picker that closed during a call asks for no more calls', async () => {
        const db = await openAs('member')
        const { answers, signal } = hold(db)
        const first = renderPersons(db)
        signal()
        await quiet()
        first.unmount()
        const { result } = renderPersons(db)
        await act(async () => answers[0]?.resolve(named('first')))
        await waitFor(() => expect(result.current.persons).toEqual(named('first')))
        await quiet()
        expect(answers).toHaveLength(1)
    })

    test('a subscription that the server refuses does not stop the list', async () => {
        const db = await openAs('member')
        const { answers, channels } = hold(db)
        const logged = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { result } = renderPersons(db)
        channels[0]?.handlers.onClose?.(new FerrobaseError('too_many_channels', 'Too many'))
        await act(async () => answers[0]?.resolve(named('first')))
        await waitFor(() => expect(result.current).toMatchObject({ isReady: true, isError: false }))
        expect(logged).toHaveBeenCalled()
    })
})

test('an answer that is too large is an error at once, and stays one until data comes', async () => {
    const db = await openAs('member')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { answers, signal } = hold(db)
    const { result } = renderPersons(db)
    const tooLarge = () => new FerrobaseError('result_too_large', 'The answer is too large')
    const failed = { persons: [], isReady: false, isError: true }
    await act(async () => answers[0]?.reject(tooLarge()))
    await waitFor(() => expect(result.current).toMatchObject(failed))

    signal()
    await waitFor(() => expect(answers).toHaveLength(2))
    // During the new call, and after it
    expect(result.current).toMatchObject(failed)
    await act(async () => answers[1]?.reject(tooLarge()))
    expect(result.current).toMatchObject(failed)

    act(() => result.current.retry())
    await act(async () => answers[2]?.resolve(named('first')))
    await waitFor(() => expect(result.current).toMatchObject({ isReady: true, isError: false }))
    expect(answers).toHaveLength(3)
})
