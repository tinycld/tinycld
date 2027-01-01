import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// A person who manages the server (`superuser`) is never a guest.

const IS_A_GUEST = {
    code: 'seat_refused',
    message: 'A guest cannot manage the server. Give this person another role first.',
}
const MANAGES_THE_SERVER = {
    code: 'seat_refused',
    message: 'A person who manages the server cannot be a guest. Remove that right first.',
}

let server: TestServer
let root: Awaited<ReturnType<TestServer['signInAs']>>

beforeAll(async () => {
    server = await startCoreServer()
    root = await server.signInAs('admin@tinycld.org')
})
afterAll(() => server?.stop())

/** `ok`, or the code and the text of the refusal. */
async function change(id: string, patch: object) {
    const answer = await root.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
    })
    if (answer.ok) return 'ok'
    const { code, message } = (await answer.json()).error
    return { code, message }
}

async function rowOf(id: string) {
    const answer = await root.fetch('/api/auth/admin/users?limit=100')
    const { users } = await answer.json()
    const { role, superuser, disabled } = users.find((user: { id: string }) => user.id === id)
    return { role, superuser, disabled }
}

describe('a guest does not manage the server', () => {
    test('a person who manages the server does not become a guest, until that right is gone', async () => {
        const { id } = await server.signIn({ role: 'member' })
        expect(await change(id, { superuser: true })).toBe('ok')
        const before = await rowOf(id)

        expect(await change(id, { role: 'guest' })).toEqual(MANAGES_THE_SERVER)
        expect(await rowOf(id)).toEqual(before)

        expect(await change(id, { superuser: false })).toBe('ok')
        expect(await change(id, { role: 'guest' })).toBe('ok')
    })

    test('a guest does not get the right to manage the server, until the role is another one', async () => {
        const { id } = await server.signIn({ role: 'guest' })
        const before = await rowOf(id)

        expect(await change(id, { superuser: true })).toEqual(IS_A_GUEST)
        expect(await rowOf(id)).toEqual(before)

        expect(await change(id, { role: 'member' })).toBe('ok')
        expect(await change(id, { superuser: true })).toBe('ok')
    })

    test('one change cannot give both', async () => {
        const { id } = await server.signIn({ role: 'member' })
        const before = await rowOf(id)
        expect(await change(id, { role: 'guest', superuser: true })).toEqual(MANAGES_THE_SERVER)
        expect(await rowOf(id)).toEqual(before)
    })

    // Ferrobase checks no write of a disabled user: the rule stops the enable
    test('a disabled person with both is not enabled', async () => {
        const { id } = await server.signIn({ role: 'guest' })
        expect(await change(id, { disabled: true })).toBe('ok')
        expect(await change(id, { superuser: true })).toBe('ok')
        expect(await change(id, { disabled: false })).toEqual(MANAGES_THE_SERVER)
        expect(await rowOf(id)).toMatchObject({ disabled: true })
    })
})
