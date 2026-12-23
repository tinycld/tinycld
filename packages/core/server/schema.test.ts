import { type Connection, connect, newId, type Row } from '@ferrobase/client'
import {
    connectAs,
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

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

const rows = (client: Client, name: Name) => rowsAt(client, `core/${name}`)

/** The rows that the server gives to this user. */
function rowsAt({ connection }: Client, address: string): Promise<Row[]> {
    return new Promise((resolve, reject) => {
        const end = connection.subscribe(
            address,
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

async function changeUser({ id }: Client, request: { method: string; body?: string }) {
    const manager = await server.signIn({ role: 'owner' })
    const answer = await manager.fetch(`/api/auth/admin/users/${id}`, {
        ...request,
        headers: { 'Content-Type': 'application/json' },
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

async function deleteUser(user: Client) {
    // The end of the session is an error of an open connection
    user.connection.close()
    await changeUser(user, { method: 'DELETE' })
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
    const renames: Row[] = [{ app: 'other' }, { name: 'renamed' }]

    test('an owner and an admin create, read, update and rename', async () => {
        for (const [role, client] of Object.entries({ owner, admin })) {
            const row = setting(`by-${role}`)
            await expect(insert(client, 'settings', row)).resolves.toBeDefined()
            await update(client, 'settings', row.id, { value: [role] })
            expect(await rows(client, 'settings')).toContainEqual(
                expect.objectContaining({ ...row, value: [role] })
            )
            const names = { app: `app-${role}`, name: `renamed-${role}` }
            await update(client, 'settings', row.id, names)
            expect(await rows(client, 'settings')).toContainEqual(
                expect.objectContaining({ ...row, ...names, value: [role] })
            )
        }
    })

    test('a manager updates the row of another manager', async () => {
        const row = setting('shared')
        await insert(owner, 'settings', row)
        await expect(update(admin, 'settings', row.id, { value: 'new' })).resolves.toBeUndefined()
    })

    test('a member reads each row and writes none', async () => {
        const row = setting('read-only-for-member')
        await insert(owner, 'settings', row)
        expect(await rows(member, 'settings')).toEqual(await rows(owner, 'settings'))
        await expect(insert(member, 'settings', setting('by-member'))).rejects.toMatchObject(denied)
        for (const change of [{ value: 'new' }, ...renames]) {
            await expect(update(member, 'settings', row.id, change)).rejects.toMatchObject(denied)
        }
        await expect(remove(member, 'settings', row.id)).rejects.toMatchObject(denied)
        expect(await rows(owner, 'settings')).toContainEqual(expect.objectContaining(row))
    })

    // The rules read the role of the user, so a user must not choose it
    test('a member and a guest do not give themselves another role', async () => {
        for (const client of [member, guest]) {
            const change = {
                op: 'update',
                collection: 'users',
                id: client.id,
                set: { role: 'admin' },
            } as const
            await expect(client.connection.write([change])).rejects.toMatchObject(denied)
        }
    })

    test('a guest reads, creates, updates, renames and deletes nothing', async () => {
        const row = setting('hidden-from-guest')
        await insert(owner, 'settings', row)
        expect(await rows(guest, 'settings')).toEqual([])
        await expect(insert(guest, 'settings', setting('by-guest'))).rejects.toMatchObject(denied)
        for (const change of [{ value: 1 }, ...renames]) {
            await expect(update(guest, 'settings', row.id, change)).rejects.toMatchObject(unseen)
        }
        await expect(remove(guest, 'settings', row.id)).rejects.toMatchObject(unseen)
        expect(await rows(owner, 'settings')).toContainEqual(expect.objectContaining(row))
    })

    test('nobody deletes', async () => {
        const row = setting('permanent')
        await insert(owner, 'settings', row)
        for (const client of [owner, admin, member]) {
            await expect(remove(client, 'settings', row.id)).rejects.toMatchObject(denied)
        }
    })

    test('one row for each app and name', async () => {
        const row = setting('unique')
        await insert(owner, 'settings', row)
        await expect(insert(owner, 'settings', { ...row, id: newId() })).rejects.toMatchObject(
            taken
        )
        await expect(
            insert(owner, 'settings', { ...row, id: newId(), app: 'other' })
        ).resolves.toBeDefined()
    })

    test('no empty app or name', async () => {
        const row = setting('not-empty')
        await insert(owner, 'settings', row)
        for (const empty of emptyNames) {
            await expect(
                insert(owner, 'settings', { ...setting('other'), ...empty })
            ).rejects.toMatchObject(denied)
            await expect(update(owner, 'settings', row.id, empty)).rejects.toMatchObject(denied)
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

    // The row of the user stays, so no cascade runs, and no package hears of the delete (G78)
    test('the rows of a deleted user stay, and nobody reads or changes them', async () => {
        const leaver = await signIn('member')
        const row = preference(leaver.id, 'theme')
        await insert(leaver, 'user_preferences', row)
        await deleteUser(leaver)
        // Nobody can read the row, but its id shows that it is there
        const sameId = { ...preference(admin.id, 'same-id'), id: row.id }
        await expect(insert(admin, 'user_preferences', sameId)).rejects.toMatchObject(taken)
        for (const client of [owner, admin, member, guest]) {
            expect(await rows(client, 'user_preferences')).not.toContainEqual(
                expect.objectContaining({ id: row.id })
            )
            await expect(remove(client, 'user_preferences', row.id)).rejects.toMatchObject(unseen)
        }
    })
})

describe('users', () => {
    // A list of people leaves the deleted ones out, and an old row still shows the name of its author
    test('of a deleted user, only the name and the state stay', async () => {
        const leaver = await signIn('member')
        await changeUser(leaver, { method: 'PATCH', body: JSON.stringify({ name: 'Ann Leaver' }) })
        const before = (await rowsAt(leaver, 'users')).find(row => row.id === leaver.id)
        expect(before).toMatchObject({ name: 'Ann Leaver', deleted: false, role: 'member' })
        await deleteUser(leaver)
        const kept = {
            id: leaver.id,
            name: 'Ann Leaver',
            deleted: true,
            _version: expect.any(Number),
        }
        const emptied = {
            disabled: true,
            email: null,
            email_verified: false,
            username: null,
            role: '',
            superuser: false,
        }
        // All the fields, so that a new one shows here
        const expected = [
            [owner, { ...kept, ...emptied }],
            [admin, { ...kept, ...emptied }],
            [member, kept],
            [guest, kept],
        ] as const
        for (const [client, row] of expected) {
            const found = (await rowsAt(client, 'users')).find(({ id }) => id === leaver.id)
            expect(found).toEqual(row)
        }
    })
})

test('a connection with no valid session gets no row and writes none', async () => {
    const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
    connections.push(connection)
    const nobody = { id: owner.id, connection }
    await expect(rows(nobody, 'settings')).rejects.toMatchObject({ code: 'signed_out' })
    const signedOut = { code: 'signed_out' }
    const row = setting('by-nobody')
    await expect(insert(nobody, 'settings', row)).rejects.toMatchObject(signedOut)
    const changes: Row[] = [{ value: 1 }, { app: 'other' }, { name: 'renamed' }]
    for (const change of changes) {
        await expect(update(nobody, 'settings', row.id, change)).rejects.toMatchObject(signedOut)
    }
    await expect(remove(nobody, 'settings', row.id)).rejects.toMatchObject(signedOut)
})
