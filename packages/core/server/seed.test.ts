import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const accounts = [
    {
        email: 'user@tinycld.org',
        username: 'tester',
        name: 'Test User',
        role: 'owner',
        superuser: false,
        password: 'TestUser1234!',
    },
    {
        email: 'collaborator@tinycld.org',
        username: 'collaborator',
        name: 'Collaborator Tester',
        role: 'member',
        superuser: false,
        password: 'TestUser1234!',
    },
    {
        email: 'admin@tinycld.org',
        username: 'admin',
        name: 'Admin',
        role: 'owner',
        superuser: true,
        password: 'AdminPass1234!',
    },
]

const signInWithPassword = (server: TestServer, name: string, password: string) =>
    server.fetch('/api/auth/sign-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, password }),
    })

describe.each(['test', 'dev'])('the environment %s', env => {
    let server: TestServer

    beforeAll(async () => {
        server = await startCoreServer(env)
    })

    afterAll(async () => {
        await server?.stop()
    })

    test.each(accounts)('$email has its values and its password', async account => {
        const { password, ...values } = account
        const { id } = await server.signInAs(account.email)
        expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/)
        const answer = await signInWithPassword(server, account.email, password)
        expect(answer.status).toBe(200)
        expect((await answer.json()).user).toMatchObject({ id, ...values })
    })
})

describe('the environment firstrun', () => {
    let server: TestServer

    beforeAll(async () => {
        server = await startCoreServer('firstrun')
    })

    afterAll(async () => {
        await server?.stop()
    })

    test.each(accounts)('has no $email', async ({ email }) => {
        await expect(server.signInAs(email)).rejects.toThrow(/404/)
    })
})

test('an unknown environment stops the start, and the error names it', async () => {
    await expect(startCoreServer('no-such-env')).rejects.toThrow(
        'the seed of core has no environment "no-such-env"'
    )
})
