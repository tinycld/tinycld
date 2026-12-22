import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startCoreServer, type TestServer } from '@tinycld/core/server/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

const app = resolve(import.meta.dirname, '../../..')
const binary = process.env.FERROBASE_BIN ?? resolve(app, '../ferrobase/ferrobase')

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

describe.each(['test', 'dev', 'test-x'])('the environment %s', env => {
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
        await expect(server.signInAs(email)).rejects.toThrow(/answered 404/)
    })

    test('has no user but the one that this test makes', async () => {
        const reader = await server.signIn({ role: 'owner' })
        const answer = await reader.fetch('/api/auth/admin/users')
        expect(answer.status).toBe(200)
        const { users } = await answer.json()
        expect(users.map((user: { id: string }) => user.id)).toEqual([reader.id])
    })
})

test.each([
    'production',
    'demo',
    'testing',
])('the environment %s stops the start, and the error says which names are permitted', async env => {
    await expect(startCoreServer(env)).rejects.toThrow(
        `the seed of core has no environment "${env}": use test, dev, firstrun or test-<word>`
    )
})

describe('a seed of a database that exists', () => {
    let data: string

    beforeEach(() => {
        data = mkdtempSync(join(tmpdir(), 'tinycld-seed-'))
    })

    afterEach(() => {
        rmSync(data, { recursive: true, force: true })
    })

    const ferrobase = (args: string[], input = '', env: Record<string, string> = {}) =>
        spawnSync(binary, [...args, '--app', app, '--data', data], {
            input,
            encoding: 'utf8',
            env: { ...process.env, FERROBASE_HTTP_PUBLIC_URL: 'http://127.0.0.1', ...env },
        })

    const seed = (env: string, settings?: Record<string, string>) =>
        ferrobase(['seed', '--env', env], '', settings)

    const seedAt = (requested: string, env = 'dev') =>
        seed(env, { FERROBASE_PKG_CORE_SEED_ANCHOR: requested })

    /** The anchor that the database holds. The seed names it when it does not take the one of a request. */
    const storedAnchor = () => {
        const { status, stderr } = seedAt('2001-01-01')
        expect(status, stderr).toBe(0)
        expect(stderr).toContain('the database keeps its anchor, not the requested one')
        return /anchor\\?":\\?"(\d{4}-\d\d-\d\d)/.exec(stderr)?.[1]
    }

    const createPerson = (email: string) => {
        const person = ['--email', email, '--role', 'owner', '--password-stdin']
        const made = ferrobase(['auth', 'create-user', ...person], 'a long password of a person\n')
        expect(made.status, made.stderr).toBe(0)
    }

    test('refuses one that has users and no seeded account', () => {
        // This seed makes the tables and no user
        const empty = seed('firstrun')
        expect(empty.status, empty.stderr).toBe(0)
        createPerson('person@example.test')
        const refused = seed('dev')
        expect(refused.status).toBe(1)
        expect(refused.stderr).toContain(
            'the seed of core does not add its test accounts to a database that has users'
        )
    })

    test('runs again on one that it filled, also after a person added a user', () => {
        for (const step of ['first', 'again', 'with a person']) {
            if (step === 'with a person') createPerson('person@example.test')
            const { status, stderr } = seed('dev')
            expect(status, `${step}: ${stderr}`).toBe(0)
        }
    })

    // These zones are 26 hours apart, so their days always differ, and one source of the day cannot fit both. The fixed
    // clock of the seed is at 2026-01-01, so an anchor from that clock fails too.
    test.each([
        'Pacific/Kiritimati',
        'Etc/GMT+12',
    ])('the anchor of a new one is the local day in %s', zone => {
        const localDay = () => new Date().toLocaleDateString('sv-SE', { timeZone: zone })
        const before = localDay()
        const { status, stderr } = seed('dev', { TZ: zone, FERROBASE_SEED_CLOCK: 'fixed' })
        expect(status, stderr).toBe(0)
        expect([before, localDay()]).toContain(storedAnchor())
    })

    test('the anchor of a new one is the requested day, and it stays at each later run', () => {
        const first = seedAt('2027-03-01')
        expect(first.status, first.stderr).toBe(0)
        expect(first.stderr).not.toContain('the database keeps its anchor')
        expect(storedAnchor()).toBe('2027-03-01')
        // A run with no request, and one of another environment, which does not own the row
        for (const env of ['dev', 'test']) {
            const { status, stderr } = seed(env)
            expect(status, `${env}: ${stderr}`).toBe(0)
            expect(storedAnchor()).toBe('2027-03-01')
        }
    })

    test('refuses a requested anchor that is not a day', () => {
        const { status, stderr } = seedAt('2027-02-30')
        expect(status).toBe(1)
        expect(stderr).toContain('the seed anchor must be a real YYYY-MM-DD day, not "2027-02-30"')
    })
})
