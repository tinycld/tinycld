import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { newId } from '@ferrobase/client'
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import { serverBuild } from '@tinycld/core/server/internal/server-build'
import {
    app,
    coreBinary,
    startCoreServer,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, describe, expect, inject, test, vi } from 'vitest'

const SETTING = 'FERROBASE_PKG_CORE_MAX_USERS'
const PASSWORD = 'NewUser12345!'
const MANAGER = { email: 'admin@tinycld.org', password: 'AdminPass1234!' }

// The seed has two owners and one member, so it uses three seats
const SEEDED = ['user@tinycld.org', 'collaborator@tinycld.org', 'admin@tinycld.org']

const noSeat = (used: number, limit: number) => ({
    code: 'seat_refused',
    message: `No seat is free: ${used} of ${limit} are in use. To free a seat, disable or remove a person. A guest uses no seat.`,
})

const authOf = ({ url }: Pick<TestServer, 'url'>) =>
    createAuth({ url, storage: memoryStorage(), plainStorage: memoryStorage() })

async function startWith(limit: string, env?: string): Promise<TestServer> {
    vi.stubEnv(SETTING, limit)
    try {
        return await startCoreServer(env)
    } finally {
        vi.unstubAllEnvs()
    }
}

/** A server with the seed and `limit` seats. A user that a test makes goes away after it. */
function serverWith(limit: number) {
    const context = {} as { server: TestServer; auth: Auth; admin: Auth['admin'] }

    beforeAll(async () => {
        context.server = await startWith(String(limit))
        // A superuser, who can also give `superuser`
        context.auth = authOf(context.server)
        await context.auth.signIn(MANAGER.email, MANAGER.password)
        await context.auth.reauth({ password: MANAGER.password })
        context.admin = context.auth.admin
    })
    afterEach(async () => {
        const { users } = await context.admin.users({ limit: 100 })
        for (const { id, email } of users) {
            if (email === null || !SEEDED.includes(email)) await context.admin.remove(id)
        }
    })
    afterAll(() => context.server?.stop())

    async function idOf(email: string): Promise<string> {
        const { users } = await context.admin.users({ limit: 100 })
        const user = users.find(row => row.email === email)
        if (user === undefined) throw new Error(`the server has no user ${email}`)
        return user.id
    }

    async function invite(role: string) {
        const id = newId()
        const email = `${id.toLowerCase()}@example.com`
        const { invite: made } = await context.admin.invite({ id, email, role })
        return { id, email, token: made.token }
    }

    const person = async (id: string) =>
        (await context.admin.users({ limit: 100 })).users.find(user => user.id === id)

    return { context, idOf, invite, person }
}

describe('with one free seat', () => {
    const { context, idOf, invite, person } = serverWith(4)

    test.each([
        'admin',
        'member',
    ])('an invite of a role %s takes it, and the next one is refused', async role => {
        await invite(role)
        await expect(invite(role)).rejects.toMatchObject(noSeat(4, 4))
        const { users } = await context.admin.users({ limit: 100 })
        expect(users).toHaveLength(4)
    })

    test('two invites at the same time do not take it together', async () => {
        const results = await Promise.allSettled([invite('member'), invite('member')])
        expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
        const refused = results.find(result => result.status === 'rejected')
        expect(refused?.reason).toMatchObject(noSeat(4, 4))
    })

    test('a user that the server makes takes it, and the next one is refused', async () => {
        await context.server.signIn({ role: 'member' })
        await expect(context.server.signIn({ role: 'member' })).rejects.toThrow(/seat_refused/)
        await context.server.signIn({ role: 'guest' })
    })

    test('a guest gets an invite with no free seat', async () => {
        await invite('member')
        const guest = await invite('guest')
        expect(await person(guest.id)).toMatchObject({ role: 'guest' })
    })

    test('a person accepts an invite with no free seat', async () => {
        const { id, token } = await invite('member')
        await authOf(context.server).acceptInvite(token, 'Accepted', PASSWORD)
        expect(await person(id)).toMatchObject({ name: 'Accepted' })
    })

    test('an enable is refused while others use each seat, and works after that', async () => {
        const collaborator = await idOf('collaborator@tinycld.org')
        await context.admin.update(collaborator, { disabled: true })
        const first = await invite('member')
        await invite('member')
        const enable = () => context.admin.update(collaborator, { disabled: false })
        await expect(enable()).rejects.toMatchObject(noSeat(4, 4))
        expect(await person(collaborator)).toMatchObject({ disabled: true })
        await context.admin.remove(first.id)
        await enable()
        expect(await person(collaborator)).toMatchObject({ disabled: false })
    })

    test('a disabled guest is enabled with no free seat', async () => {
        const guest = await invite('guest')
        await context.admin.update(guest.id, { disabled: true })
        await invite('member')
        await context.admin.update(guest.id, { disabled: false })
        expect(await person(guest.id)).toMatchObject({ disabled: false })
    })

    test('a guest becomes a member only with a free seat, and a member who becomes a guest frees one', async () => {
        const guest = await invite('guest')
        const member = await invite('member')
        const promote = () => context.admin.update(guest.id, { role: 'member' })
        await expect(promote()).rejects.toMatchObject(noSeat(4, 4))
        expect(await person(guest.id)).toMatchObject({ role: 'guest' })
        await context.admin.update(member.id, { role: 'guest' })
        await promote()
        expect(await person(guest.id)).toMatchObject({ role: 'member' })
    })

    test('a guest gets `superuser` with no free seat', async () => {
        const guest = await invite('guest')
        await invite('member')
        await context.admin.update(guest.id, { superuser: true })
        expect(await person(guest.id)).toMatchObject({ superuser: true })
        await context.admin.update(guest.id, { superuser: false })
    })
})

// The seed ran with this limit, so this also proves that a seed needs no free seat
describe('with more seats in use than the limit', () => {
    const { context, idOf, invite, person } = serverWith(1)

    test('the seed made each account', async () => {
        for (const email of SEEDED) expect(await idOf(email)).toBeTruthy()
    })

    test('a new member is refused', async () => {
        await expect(invite('member')).rejects.toMatchObject(noSeat(3, 1))
    })

    // The last test here: the account that it changes has no way back
    test('each change that takes no more seats works', async () => {
        const id = await idOf('collaborator@tinycld.org')
        await context.admin.update(id, { name: 'New Name' })
        await context.admin.update(id, { role: 'admin' })
        await context.admin.update(id, { role: 'member' })
        await context.admin.update(id, { superuser: true })
        expect(await person(id)).toMatchObject({ name: 'New Name', superuser: true })
        await context.admin.update(id, { superuser: false })
        await context.admin.update(id, { disabled: true })
        expect(await person(id)).toMatchObject({ disabled: true })
        await context.admin.remove(id)
        expect(await person(id)).toBeUndefined()
    })
})

/** The first match of `pattern` in the lines of `stream`. It reads to the end, so the server never waits for a full pipe. */
function firstMatch(stream: NodeJS.ReadableStream, pattern: RegExp): Promise<string> {
    return new Promise((resolve, reject) => {
        const lines = createInterface({ input: stream })
        lines.on('line', line => {
            const [, found] = pattern.exec(line) ?? []
            if (found) resolve(found)
        })
        lines.on('close', () => reject(new Error(`the server ended with no line for ${pattern}`)))
    })
}

// The setup is open while there is no superuser, so other users can have each seat already
test('the setup makes the first owner while a member has the only seat', async () => {
    // Not `startCoreServer`: the server needs the setting of the seats in its environment
    const binary = coreBinary()
    const prebuilt = await serverBuild(inject('serverBuildDir'), binary)
    const args = ['test-server', '--app', app, '--prebuilt', prebuilt, '--env', 'firstrun']
    const child = spawn(binary, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, [SETTING]: '1' },
    })
    const ended = new Promise(resolve => child.once('close', resolve))
    try {
        // The ready line has both
        const ready = JSON.parse(await firstMatch(child.stdout, /^(\{"event":"ready".*)$/))
        const { url, setupToken: token, controlToken } = ready
        // As `signIn` of `startServer`
        const made = await fetch(new URL('/_test/user', url), {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-ferrobase-control': controlToken,
            },
            body: JSON.stringify({ role: 'member' }),
        })
        expect(made.ok, await made.text()).toBe(true)
        const auth = authOf({ url })
        await auth.setup({
            token,
            id: newId(),
            email: 'first@example.com',
            name: 'First Owner',
            password: PASSWORD,
        })
        expect(auth.user).toMatchObject({ role: 'owner' })
        const second = { id: newId(), email: 'second@example.com', role: 'member' }
        await expect(auth.admin.invite(second)).rejects.toMatchObject(noSeat(2, 1))
    } finally {
        child.stdin.end()
        await ended
    }
})

describe('the setting `maxUsers`', () => {
    // So the hook never sees a value of another type: the operator reads the fault at the start
    test.each([
        'ten',
        '',
        '1.5',
        '9223372036854775808',
    ])('stops the start with the value "%s"', async value => {
        await expect(startWith(value)).rejects.toThrow(/maxUsers.* is not an int/)
    })

    test.each([
        '0',
        '-1',
        '9223372036854775807',
    ])('refuses nobody with the value %s', async value => {
        const server = await startWith(value)
        try {
            await expect(server.signIn({ role: 'member' })).resolves.toBeDefined()
        } finally {
            await server.stop()
        }
    })
})
