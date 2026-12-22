import { type Connection, connect, newId, type Row } from '@ferrobase/client'
import {
    connectAs,
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { SEED_ANCHOR } from '../../../lib/seed/seed-anchor'

type Role = 'owner' | 'admin' | 'member' | 'guest'
type Name = 'settings' | 'user_preferences'

interface Client {
    id: string
    connection: Connection
}

let server: TestServer
const connections: Connection[] = []

async function signIn(role: Role): Promise<Client> {
    const user = await server.signIn({ role })
    const connection = await connectAs(server, user)
    connections.push(connection)
    return { id: user.id, connection }
}

const options = { jsonFields: new Set(['value']) }

async function insert({ connection }: Client, name: Name, row: Row) {
    await connection.write([{ op: 'insert', collection: `core/${name}`, row }], options)
    return row
}

const update = ({ connection }: Client, name: Name, id: string, set: Row) =>
    connection.write([{ op: 'update', collection: `core/${name}`, id, set }], options)

const remove = ({ connection }: Client, name: Name, id: string) =>
    connection.write([{ op: 'delete', collection: `core/${name}`, id }])

/** The rows that the server gives to this user. */
function rows({ connection }: Client, name: Name): Promise<Row[]> {
    return new Promise((resolve, reject) => {
        const end = connection.subscribe(
            `core/${name}`,
            { where: null },
            {
                onSnapshot(found) {
                    resolve(found)
                    queueMicrotask(() => end())
                },
                onDelta() {},
                onInsert() {},
                onUpdate() {},
                onDelete() {},
                onError: reject,
            }
        )
    })
}

const setting = (name: string) => ({ id: newId(), app: 'core', name, value: { on: true } })
const preference = (user: string, name: string) => ({ ...setting(name), user })

const emptyNames: Row[] = [{ app: '' }, { name: '' }]

const denied = { code: 'rule_denied' }
const unseen = { code: 'not_found' }
const taken = { code: 'conflict' }

let owner: Client
let admin: Client
let member: Client
let guest: Client

beforeAll(async () => {
    server = await startCoreServer()
    owner = await signIn('owner')
    admin = await signIn('admin')
    member = await signIn('member')
    guest = await signIn('guest')
})

afterAll(async () => {
    for (const connection of connections) connection.close()
    await server?.stop()
})

describe('settings', () => {
    test('an owner, an admin and a member create, read and update', async () => {
        for (const [role, client] of Object.entries({ owner, admin, member })) {
            const row = setting(`by-${role}`)
            await expect(insert(client, 'settings', row)).resolves.toBeDefined()
            await expect(
                update(client, 'settings', row.id, { value: [role] })
            ).resolves.toBeUndefined()
            expect(await rows(client, 'settings')).toContainEqual(
                expect.objectContaining({ ...row, value: [role] })
            )
        }
    })

    test('a member updates the row of another user', async () => {
        const row = setting('shared')
        await insert(owner, 'settings', row)
        await expect(update(member, 'settings', row.id, { value: 'new' })).resolves.toBeUndefined()
    })

    test('a guest reads, creates, updates and deletes nothing', async () => {
        const row = setting('hidden-from-guest')
        await insert(member, 'settings', row)
        expect(await rows(guest, 'settings')).toEqual([])
        await expect(insert(guest, 'settings', setting('by-guest'))).rejects.toMatchObject(denied)
        await expect(update(guest, 'settings', row.id, { value: 1 })).rejects.toMatchObject(unseen)
        await expect(remove(guest, 'settings', row.id)).rejects.toMatchObject(unseen)
    })

    test('nobody deletes', async () => {
        const row = setting('permanent')
        await insert(member, 'settings', row)
        for (const client of [owner, admin, member]) {
            await expect(remove(client, 'settings', row.id)).rejects.toMatchObject(denied)
        }
    })

    test('one row for each app and name', async () => {
        const row = setting('unique')
        await insert(member, 'settings', row)
        await expect(insert(member, 'settings', { ...row, id: newId() })).rejects.toMatchObject(
            taken
        )
        await expect(
            insert(member, 'settings', { ...row, id: newId(), app: 'other' })
        ).resolves.toBeDefined()
    })

    test('nobody but the seed writes the anchor of the seed', async () => {
        const anchor = { app: 'core', name: SEED_ANCHOR }
        const changes: Row[] = [{ value: '2001-01-01' }, { name: 'old.anchor' }]
        const found = (await rows(owner, 'settings')).find(row => row.name === anchor.name)
        const id = String(found?.id)
        for (const client of [owner, admin, member]) {
            for (const change of changes) {
                await expect(update(client, 'settings', id, change)).rejects.toMatchObject(denied)
            }
            const other = setting(newId())
            const second = { ...other, ...anchor }
            await expect(insert(client, 'settings', second)).rejects.toMatchObject(denied)
            await insert(client, 'settings', other)
            await expect(
                update(client, 'settings', other.id, { name: anchor.name })
            ).rejects.toMatchObject(denied)
            // The name belongs to core. Another app can have a setting of that name.
            const own = { ...setting(anchor.name), app: newId() }
            await expect(insert(client, 'settings', own)).resolves.toBeDefined()
        }
        expect(await rows(owner, 'settings')).toContainEqual(found)
    })

    test('no empty app or name', async () => {
        const row = setting('not-empty')
        await insert(member, 'settings', row)
        for (const empty of emptyNames) {
            await expect(
                insert(member, 'settings', { ...setting('other'), ...empty })
            ).rejects.toMatchObject(denied)
            await expect(update(member, 'settings', row.id, empty)).rejects.toMatchObject(denied)
        }
    })
})

describe('user_preferences', () => {
    test('each role creates, reads, updates and deletes its own row', async () => {
        for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
            const client = await signIn(role)
            const row = preference(client.id, 'theme')
            await expect(insert(client, 'user_preferences', row)).resolves.toBeDefined()
            await update(client, 'user_preferences', row.id, { value: 'dark' })
            expect(await rows(client, 'user_preferences')).toEqual([
                expect.objectContaining({ ...row, value: 'dark' }),
            ])
            await remove(client, 'user_preferences', row.id)
            expect(await rows(client, 'user_preferences')).toEqual([])
        }
    })

    test('nobody reads or changes the row of another user', async () => {
        const row = preference(member.id, 'private')
        await insert(member, 'user_preferences', row)
        for (const client of [owner, admin, guest]) {
            expect(await rows(client, 'user_preferences')).toEqual([])
            await expect(
                update(client, 'user_preferences', row.id, { value: 1 })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, 'user_preferences', row.id)).rejects.toMatchObject(unseen)
        }
    })

    test('nobody makes a row for another user, or gives a row away', async () => {
        await expect(
            insert(member, 'user_preferences', preference(owner.id, 'planted'))
        ).rejects.toMatchObject(denied)
        const row = preference(member.id, 'kept')
        await insert(member, 'user_preferences', row)
        await expect(
            update(member, 'user_preferences', row.id, { user: owner.id })
        ).rejects.toMatchObject(denied)
    })

    test('one row for each user, app and name', async () => {
        const row = preference(member.id, 'unique')
        await insert(member, 'user_preferences', row)
        await expect(
            insert(member, 'user_preferences', { ...row, id: newId() })
        ).rejects.toMatchObject(taken)
        await expect(
            insert(admin, 'user_preferences', preference(admin.id, 'unique'))
        ).resolves.toBeDefined()
    })

    test('no empty app or name', async () => {
        const row = preference(member.id, 'not-empty')
        await insert(member, 'user_preferences', row)
        for (const empty of emptyNames) {
            await expect(
                insert(member, 'user_preferences', { ...preference(member.id, 'other'), ...empty })
            ).rejects.toMatchObject(denied)
            await expect(update(member, 'user_preferences', row.id, empty)).rejects.toMatchObject(
                denied
            )
        }
    })

    test('the delete of a user deletes the rows of the user', async () => {
        const manager = await server.signIn({ role: 'owner' })
        const leaver = await signIn('member')
        const row = preference(leaver.id, 'theme')
        await insert(leaver, 'user_preferences', row)
        // Nobody else can read the row, but its id shows if it is there
        const sameId = { ...preference(admin.id, 'same-id'), id: row.id }
        await expect(insert(admin, 'user_preferences', sameId)).rejects.toMatchObject(taken)
        const answer = await manager.fetch(`/api/auth/admin/users/${leaver.id}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
        })
        expect(answer.status, await answer.text()).toBe(204)
        await expect(insert(admin, 'user_preferences', sameId)).resolves.toBeDefined()
    })
})

test('a connection with no valid session gets no row and writes none', async () => {
    const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
    connections.push(connection)
    const nobody = { id: owner.id, connection }
    await expect(rows(nobody, 'settings')).rejects.toMatchObject({ code: 'signed_out' })
    await expect(insert(nobody, 'settings', setting('by-nobody'))).rejects.toMatchObject({
        code: 'signed_out',
    })
})
