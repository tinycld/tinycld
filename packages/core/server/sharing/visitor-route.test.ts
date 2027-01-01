import { resolve } from 'node:path'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { makeFeatureApp, type ScratchApp, testClients } from '@tinycld/core/server-test-helpers'
import { afterAll, beforeAll, expect, test } from 'vitest'

// `shareVisitorKind` does not ask if the user is disabled: the server refuses such a user before a route of a package

let app: ScratchApp
let server: TestServer

beforeAll(async () => {
    app = makeFeatureApp(
        resolve(import.meta.dirname, '../../../../tests/fixtures/packages/sharestub')
    )
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
})

afterAll(async () => {
    await server?.stop()
    app?.remove()
})

test('a disabled user does not reach the visitor route, with the session that it had', async () => {
    const clients = testClients(server)
    const owner = await clients.signIn('owner')
    const user = await clients.signIn('member')
    const ask = () =>
        user.fetch('/api/sharestub/share/visitor', {
            method: 'POST',
            body: JSON.stringify({ token: 'x'.repeat(64) }),
        })
    // The route runs for a live user: there is no such link
    expect((await ask()).status).toBe(404)
    const disabled = await owner.fetch(`/api/auth/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ disabled: true }),
    })
    expect(disabled.status, await disabled.text()).toBe(200)
    expect((await ask()).status).toBe(401)
    clients.close()
})
