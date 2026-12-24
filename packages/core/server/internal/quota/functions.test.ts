import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

const MAX = Number.MAX_SAFE_INTEGER

/** A server with the limits of an operator, and one user of each role. */
function serverWith(limits: { orgBytes?: number; maxUsers?: number }) {
    const directory = mkdtempSync(join(tmpdir(), 'tinycld-headroom-'))
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    const users = {} as Record<'owner' | 'admin' | 'member' | 'guest', SignedInClient>

    beforeAll(async () => {
        // The data of the server goes there
        vi.stubEnv('TMPDIR', directory)
        if (limits.orgBytes !== undefined) {
            vi.stubEnv('FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES', String(limits.orgBytes))
        }
        if (limits.maxUsers !== undefined) {
            vi.stubEnv('FERROBASE_PKG_CORE_MAX_USERS', String(limits.maxUsers))
        }
        try {
            server = await startCoreServer()
        } finally {
            vi.unstubAllEnvs()
        }
        clients = testClients(server)
        for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
            users[role] = await clients.signIn(role)
        }
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    /** Core has no package that stores files, so the counters are written with no hook. */
    function withDatabase(run: (database: DatabaseSync) => void) {
        const [path] = globSync(join(directory, '*/db/data.sqlite'))
        const database = new DatabaseSync(path)
        try {
            database.exec('PRAGMA busy_timeout = 5000')
            run(database)
        } finally {
            database.close()
        }
    }

    /** The counter of one package: of a user, or with null of the organization. */
    const count = (bytes: number, user: string | null, pkg = 'widgets') =>
        withDatabase(database => {
            const sql = `INSERT INTO core_storage_usage (id, entry, package, user, bytes, _version, _seq)
                VALUES (?, ?, ?, ?, ?, 1, 1)`
            database.prepare(sql).run(newId(), `${pkg}:${user ?? ''}`, pkg, user, bytes)
        })

    beforeEach(() =>
        withDatabase(database =>
            database.exec('DELETE FROM core_storage_usage; DELETE FROM core_settings;')
        )
    )

    return {
        users,
        count,
        setUserLimit: (value: number) =>
            insert(users.owner, 'core/settings', { id: newId(), ...STORAGE_LIMIT, value }),
    }
}

const headroom = async ({ connection }: SignedInClient) =>
    (await connection.call('core.storageHeadroom', null)) as Rpc['core.storageHeadroom']['result']

const seatLimit = async ({ connection }: SignedInClient) =>
    (await connection.call('core.seatLimit', null)) as Rpc['core.seatLimit']['result']

const free = (availableBytes: number, scope: 'organization' | 'user') => ({
    limited: true,
    availableBytes,
    scope,
})

describe('the free storage with a limit of the organization', () => {
    const { users, count, setUserLimit } = serverWith({ orgBytes: 100 })

    test('is all of the limit for an empty server', async () => {
        for (const user of Object.values(users)) {
            expect(await headroom(user)).toEqual(free(100, 'organization'))
        }
    })

    test('is the smaller one, of the user', async () => {
        await setUserLimit(40)
        expect(await headroom(users.member)).toEqual(free(40, 'user'))
    })

    test('is of the organization in a tie', async () => {
        await setUserLimit(40)
        count(60, null)
        expect(await headroom(users.member)).toEqual(free(40, 'organization'))
    })

    test('is never below 0', async () => {
        await setUserLimit(40)
        count(45, null)
        count(45, users.member.id)
        expect(await headroom(users.member)).toEqual(free(0, 'user'))
        count(100, null, 'gadgets')
        expect(await headroom(users.member)).toEqual(free(0, 'organization'))
    })

    test('has the bytes of each package, and of this user only', async () => {
        await setUserLimit(50)
        count(10, users.member.id)
        count(5, users.member.id, 'gadgets')
        count(30, users.admin.id)
        expect(await headroom(users.member)).toEqual(free(35, 'user'))
        expect(await headroom(users.admin)).toEqual(free(20, 'user'))
    })

    // A guest reads no settings, and can own files
    test('has the limit of a user for a guest', async () => {
        await setUserLimit(40)
        count(15, users.guest.id)
        expect(await headroom(users.guest)).toEqual(free(25, 'user'))
    })

    test('is 0 with a full counter', async () => {
        count(MAX, null)
        expect(await headroom(users.member)).toEqual(free(0, 'organization'))
    })

    test('is 0 when the sum is too large to read', async () => {
        await setUserLimit(40)
        count(MAX, users.member.id)
        count(MAX, users.member.id, 'gadgets')
        expect(await headroom(users.member)).toEqual(free(0, 'user'))
    })
})

describe('the free storage with no limit of the organization', () => {
    const { users, count, setUserLimit } = serverWith({})

    test('has no limit with no limit of a user', async () => {
        count(MAX, null)
        expect(await headroom(users.member)).toEqual({ limited: false })
    })

    test('has no limit with the limit of a user at 0', async () => {
        await setUserLimit(0)
        expect(await headroom(users.member)).toEqual({ limited: false })
    })

    test('is of the user with a limit of a user', async () => {
        await setUserLimit(40)
        expect(await headroom(users.member)).toEqual(free(40, 'user'))
    })

    test('has 0 as the limit of the seats', async () => {
        expect(await seatLimit(users.owner)).toEqual({ limit: 0 })
    })
})

describe('the seats', () => {
    // Three seats for the seed, and one for each user of `serverWith` but the guest
    const { users } = serverWith({ maxUsers: 6 })

    test.each(['owner', 'admin', 'member'] as const)('the role %s gets the limit', async role => {
        expect(await seatLimit(users[role])).toEqual({ limit: 6 })
    })

    test('a guest is refused', async () => {
        await expect(seatLimit(users.guest)).rejects.toMatchObject({
            code: 'rejected',
            reason: 'not_allowed',
        })
    })

    // The client counts the seats from `users`, so it needs the fields of the rule there
    test.each(['owner', 'admin'] as const)('an %s reads who uses a seat', async role => {
        const all = await rows(users[role], 'users')
        const counted = all.filter(row =>
            usesSeat(row as unknown as Parameters<typeof usesSeat>[0])
        )
        const ids = counted.map(({ id }) => id)
        expect(ids).toEqual(expect.arrayContaining([users.owner.id, users.member.id]))
        expect(ids).not.toContain(users.guest.id)
        for (const row of all) expect(row).toHaveProperty('disabled', expect.any(Boolean))
    })

    test('a member reads them only on the own row, so only a manager can count', async () => {
        const all = await rows(users.member, 'users')
        const readable = all.filter(row => 'role' in row || 'disabled' in row)
        expect(readable.map(({ id }) => id)).toEqual([users.member.id])
    })
})
