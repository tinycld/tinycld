// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { usePersons } from '@tinycld/core/client/lib/use-persons'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

// The order of the call and the changes of `users`, which a spec cannot hold still. The screens have e2e tests.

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

async function changeUser(id: string, set: object) {
    const manager = await server.signIn({ role: 'owner' })
    const answer = await manager.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(set),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

test('one call gives the persons', async () => {
    const db = await openAs('member')
    const call = vi.spyOn(db.connection, 'call')
    const { result } = renderPersons(db)
    expect(result.current).toMatchObject({ persons: [], isReady: false, isError: false })
    await waitFor(() => expect(result.current.isReady).toBe(true))
    expect(result.current.persons.map(({ id }) => id)).toContain(db.userId)
    expect(call).toHaveBeenCalledTimes(1)
})

test.each(['member', 'owner'])('a change of a user reaches the open list of a %s', async role => {
    const db = await openAs(role)
    const { result } = renderPersons(db)
    await waitFor(() => expect(result.current.isReady).toBe(true))

    const { id } = await server.signIn({ role: 'member' })
    const person = () => result.current.persons.find(entry => entry.id === id)
    await waitFor(() => expect(person()).toMatchObject({ isGuest: false }))
    await changeUser(id, { name: 'Ann Arbor' })
    await waitFor(() => expect(person()).toMatchObject({ name: 'Ann Arbor' }))
    // A member reads neither the role nor the state of another user
    await changeUser(id, { role: 'guest' })
    await waitFor(() => expect(person()).toMatchObject({ isGuest: true }))
    await changeUser(id, { disabled: true })
    await waitFor(() => expect(person()).toBeUndefined())
})

test('a call that fails is an error and no empty list, and retry reads again', async () => {
    const db = await openAs('member')
    db.queryClient.setDefaultOptions({ queries: { retry: false } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const call = vi
        .spyOn(db.connection, 'call')
        .mockRejectedValue(new FerrobaseError('server_error', 'The server failed'))
    const { result } = renderPersons(db)
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(result.current.isReady).toBe(false)

    call.mockRestore()
    act(() => result.current.retry())
    await waitFor(() => expect(result.current.isReady).toBe(true))
    expect(result.current.isError).toBe(false)
})
