// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
//
// The role can change while the app is open, and the groups of the old role must not stay.
import { cleanup } from '@testing-library/react'
import { useOperatorGroups } from '@tinycld/core/client/internal/lib/operator/use-operator'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { openDb } from '@tinycld/core/client/lib/data'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())
afterEach(cleanup)

test('the groups of an admin go when the person becomes a member', async () => {
    const owner = await server.signIn({ role: 'owner' })
    const { id, token, fetch } = await server.signIn({ role: 'admin' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    // The session of the app is in a store of its own. The answers are those of the server
    vi.spyOn(db, 'fetch').mockImplementation(fetch)

    const { until } = renderLiveHook(useOperatorGroups, { db })
    await until(({ groups }) => expect(groups).toEqual(['backups']))
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'member' }),
    })
    expect(answer.status).toBe(200)
    await until(({ groups }) => expect(groups).toEqual([]))
})
