import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { WEB_FORM_KINDS } from '@tinycld/core/shared/internal/lib/forms/core-hosts'
import { afterAll, beforeAll, expect, test } from 'vitest'

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})

afterAll(async () => {
    await server?.stop()
})

const PATH = '/api/core/forms/hosts'

test.each(['owner', 'admin', 'member'] as const)('an %s reads the form hosts', async role => {
    const answer = await (await server.signIn({ role })).fetch(PATH)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toEqual({
        hosts: [{ key: 'core:web_form', label: 'Web form', kinds: WEB_FORM_KINDS, builtins: [] }],
    })
})

test('a guest gets 403, and a request with no session 401', async () => {
    const guest = await server.signIn({ role: 'guest' })
    expect((await guest.fetch(PATH)).status).toBe(403)
    expect((await server.fetch(PATH)).status).toBe(401)
})
