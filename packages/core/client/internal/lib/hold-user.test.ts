// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { holdUser } from '@tinycld/core/client/internal/lib/hold-user'
import { openDb } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { performMutations } from '@tinycld/core/client/lib/mutations'
import { useRecord } from '@tinycld/core/client/lib/use-record'
import { useUsers } from '@tinycld/core/client/lib/use-users'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { createElement, type ReactNode } from 'react'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(() => server?.stop())

test('a held row stays in the store when its screen goes, and another row goes', async () => {
    const { id, token } = await server.signIn({ role: 'admin' })
    const other = await server.signIn({ role: 'member' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => {
        cleanup()
        db.close()
    })
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(DbProvider, { db }, children)
    const screen = renderHook(
        () => {
            const users = useUsers()
            return { users, own: useRecord(users, id), other: useRecord(users, other.id) }
        },
        { wrapper }
    )
    await waitFor(() => {
        expect(screen.result.current.own.record).toBeDefined()
        expect(screen.result.current.other.record).toBeDefined()
    })
    const { users } = screen.result.current

    const release = holdUser(users, id)
    screen.unmount()
    await waitFor(() => expect(users.has(other.id)).toBe(false))
    expect(users.has(id)).toBe(true)
    await performMutations(function* () {
        yield users.update(id, draft => {
            draft.avatar_color = 'teal'
        })
    })

    await release()
    await waitFor(() => expect(users.has(id)).toBe(false))
})
