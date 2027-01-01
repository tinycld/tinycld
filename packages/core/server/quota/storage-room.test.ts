import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { type StorageRoom, storageRoom } from '@tinycld/core/server/quota/storage-room'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, int, relation } from '@ferrobase/client/schema'
const everyone = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    files: collection({
        fields: { size: int({ required: true }), owner: relation('users', { onDelete: 'setNull' }) },
        indexes: [{ fields: ['owner', 'size'] }],
        rules: everyone,
    }),
})
`

const SERVER = `
import { cron, hooks, jobs, log, reject, rpc } from 'ferrobase:server'
import { storageRoom } from '@tinycld/core/server/quota/storage-room'
import { registerStorageSources } from '@tinycld/core/server/quota/storage-source'

registerStorageSources({ cron, hooks, jobs, log, reject }, [
    { package: 'widgets', collection: 'widgets/files', sizeField: 'size', ownerField: 'owner' },
])
rpc.define('widgets.room', ({ user, bytes }, ctx) =>
    storageRoom(ctx.admin.db, { package: 'widgets', user, bytes })
)
`

let app: ScratchApp

beforeAll(() => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
})
afterAll(() => app?.remove())

/** A server with the limit of an operator for the organization, 0 is "no limit". */
function serverWith(orgLimit: number) {
    let directory: string
    let server: TestServer
    let clients: ReturnType<typeof testClients>
    const users = {} as Record<'owner' | 'member' | 'guest', SignedInClient>

    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), 'tinycld-room-'))
        vi.stubEnv('TMPDIR', directory)
        vi.stubEnv('FERROBASE_PKG_CORE_ORG_STORAGE_LIMIT_BYTES', String(orgLimit))
        try {
            server = await startServer({ app: app.dir, env: 'test' })
        } finally {
            vi.unstubAllEnvs()
        }
        clients = testClients(server)
        for (const role of ['owner', 'member', 'guest'] as const) {
            users[role] = await clients.signIn(role)
        }
    })
    afterAll(async () => {
        clients?.close()
        await server?.stop()
        rmSync(directory, { recursive: true, force: true })
    })

    const addFile = (user: SignedInClient, size: number) =>
        insert(user, 'widgets/files', { id: newId(), size, owner: user.id })

    return {
        users,
        addFile,
        room: async (user: string | null, bytes: number) =>
            (await users.member.connection.call('widgets.room', { user, bytes })) as StorageRoom,
        counters: async () =>
            (await rows(users.owner, 'core/storage_usage')).map(({ entry, bytes }) => ({
                entry,
                bytes,
            })),
        setUserLimit: (value: number) =>
            insert(users.owner, 'core/settings', { id: newId(), ...STORAGE_LIMIT, value }),
    }
}

const ROOM = { hasRoom: true }
const full = (scope: 'Organization' | 'User') => ({
    hasRoom: false,
    code: 'storage_full',
    message: expect.stringContaining(`${scope} storage limit exceeded`),
})

// Each would give a wrong answer with no message: an empty name is the counter of the organization, and a size that is
// no number of bytes counts as 0
test.each([
    ['an empty name of a user', '', 1, /user/],
    ['a size below 0', null, -1, /bytes/],
    ['a size that is not a number', null, Number.NaN, /bytes/],
    ['a size with a part of a byte', null, 1.5, /bytes/],
    ['a size with no end', null, Number.POSITIVE_INFINITY, /bytes/],
])('a question with %s is a fault of the caller', async (_case, user, bytes, text) => {
    const transaction = vi.fn()
    const question = storageRoom({ transaction }, { package: 'widgets', user, bytes })
    await expect(question).rejects.toThrow(text)
    expect(transaction).not.toHaveBeenCalled()
})

// The tests of one server share its data, and run in this order
describe('the room for bytes with a limit of the organization', () => {
    const { users, room, addFile, counters, setUserLimit } = serverWith(1000)

    test('a user with no limit has the room of the organization', async () => {
        expect(await room(users.member.id, 1000)).toEqual(ROOM)
        expect(await room(users.member.id, 1001)).toEqual(full('Organization'))
        expect(await room(null, 1001)).toEqual(full('Organization'))
    })

    test('the question counts nothing', async () => {
        expect(await counters()).toEqual([])
    })

    test('a user has the room of the own limit', async () => {
        await setUserLimit(100)
        await addFile(users.member, 60)
        const before = await counters()
        expect(await room(users.member.id, 40)).toEqual(ROOM)
        expect(await room(users.member.id, 41)).toEqual(full('User'))
        expect(await room(users.guest.id, 100)).toEqual(ROOM)
        expect(await room(null, 940)).toEqual(ROOM)
        expect(await counters()).toEqual(before)
    })

    test('a full storage has no room, with the text of a refused write', async () => {
        await addFile(users.member, 40)
        const answer = await room(users.member.id, 1)
        expect(answer).toEqual(full('User'))
        await expect(addFile(users.member, 1)).rejects.toMatchObject({
            reason: 'storage_full',
            message: expect.stringContaining((answer as { message: string }).message),
        })
    })
})

describe('the room for bytes with no limit of the organization', () => {
    const { users, room, addFile, setUserLimit } = serverWith(0)

    test('a user with no limit has room', async () => {
        await addFile(users.member, 5000)
        expect(await room(users.member.id, Number.MAX_SAFE_INTEGER)).toEqual(ROOM)
    })

    test('a user with a full limit has none, and shared data has room', async () => {
        await setUserLimit(100)
        expect(await room(users.member.id, 1)).toEqual(full('User'))
        expect(await room(null, 1)).toEqual(ROOM)
    })
})
