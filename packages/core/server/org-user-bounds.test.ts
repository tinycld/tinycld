// The size of what a user can write in the own row of `users`. Server code reads whole rows, and a call has a memory of
// 16 MiB. So one user with very large texts could stop the list of persons for everybody.
import { globSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { connect, newId } from '@ferrobase/client'
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import {
    type Client,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { avatarTextsSchema } from '@tinycld/core/shared/lib/avatar'
import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest'

const PASSWORD = 'TestUser1234!'

// The server keeps its database here
const temporary = mkdtempSync(join(tmpdir(), 'tinycld-bounds-'))

let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    vi.stubEnv('TMPDIR', temporary)
    server = await startCoreServer()
    vi.unstubAllEnvs()
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    rmSync(temporary, { recursive: true, force: true })
})

// One character that is not Latin: then the runtime takes two bytes for each character of the text
const LARGE = `€${'x'.repeat(900_000)}`
const TEXTS = ['avatar_crop', 'avatar_color', 'avatar_emoji'] as const

const personsFor = async ({ connection }: Client) =>
    (await connection.call('core.persons', null)) as Rpc['core.persons']['result']

const userRow = async (client: Client, id: string) =>
    (await rows(client, 'users')).find(row => row.id === id)

const refused = (field: string) => ({ code: 'rejected', reason: `${field}_invalid`, field })

test('a member with very large texts does not stop the list of persons', async () => {
    const member = await clients.signIn('member')
    for (const field of TEXTS) {
        await update(member, 'users', member.id, { [field]: LARGE }).catch(() => {})
    }
    expect((await personsFor(owner)).map(({ id }) => id)).toContain(member.id)
})

test.each([
    ['avatar_crop', 'x'.repeat(201)],
    ['avatar_crop', '{"x":0.5}'],
    ['avatar_crop', `{"x":0.5,"y":0.5,"zoom":1,"aspect":1${' '.repeat(200)}}`],
    ['avatar_color', '#0d9488'],
    ['avatar_color', 'x'.repeat(21)],
    ['avatar_emoji', 'x'.repeat(17)],
])('the server refuses a wrong %s, and the refusal names the field', async (field, value) => {
    const member = await clients.signIn('member')
    await expect(update(member, 'users', member.id, { [field]: value })).rejects.toMatchObject(
        refused(field)
    )
    expect((await userRow(member, member.id))?.[field]).toBeNull()
})

test('what the app writes, and a null, stay possible', async () => {
    const member = await clients.signIn('member')
    const longest = { x: 0.123456789012345, y: 0.123456789012345, zoom: 7.123456789012345 }
    const texts = {
        avatar_crop: JSON.stringify({ ...longest, aspect: 0.123456789012345 }),
        avatar_color: 'teal',
        // 15 units: the longest emoji of the picker
        avatar_emoji: '🧑🏿‍❤️‍💋‍🧑🏾',
    }
    await update(member, 'users', member.id, texts)
    expect(await userRow(member, member.id)).toMatchObject(texts)
    const none = { avatar_crop: null, avatar_color: null, avatar_emoji: null }
    await update(member, 'users', member.id, none)
    expect(await userRow(member, member.id)).toMatchObject(none)
})

test('an emoji of many joined parts is one that the form takes, and the server stores it', async () => {
    const member = await clients.signIn('member')
    // 11 characters, and 19 for `length`
    const texts = { avatar_emoji: '👨🏽‍👩🏽‍👧🏽‍👦🏽' }
    expect(avatarTextsSchema.partial().parse(texts)).toEqual(texts)
    await update(member, 'users', member.id, texts)
    expect(await userRow(member, member.id)).toMatchObject(texts)
})

test('a write of more than one operation does not go around the bound', async () => {
    const member = await clients.signIn('member')
    const op = (set: Record<string, string>) =>
        ({ op: 'update', collection: 'users', id: member.id, set }) as const
    const write = member.connection.write([
        op({ avatar_color: 'teal' }),
        op({ avatar_emoji: 'x'.repeat(17) }),
    ])
    await expect(write).rejects.toMatchObject(refused('avatar_emoji'))
    expect((await userRow(member, member.id))?.avatar_color).toBeNull()
})

test('an API token and an administrator who works as a person do not go around the bound', async () => {
    const authOf = async (email: string, password: string) => {
        const auth = createAuth({
            url: server.url,
            storage: memoryStorage(),
            plainStorage: memoryStorage(),
        })
        await auth.signIn(email, password)
        await auth.reauth({ password })
        return auth
    }
    const own = await authOf('user@tinycld.org', PASSWORD)
    const id = own.user?.id ?? expect.fail('nobody is signed in')
    const { token } = await own.createApiToken({
        name: 'Script',
        scopes: ['read', 'write'],
        expiresInDays: null,
    })
    const answer = await fetch(`${server.url}/api/ferrobase/v1/records/write`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': newId(),
        },
        body: JSON.stringify({
            ops: [{ op: 'update', collection: 'users', id, set: { avatar_color: 'x'.repeat(21) } }],
        }),
    })
    expect(answer.status).toBeGreaterThanOrEqual(400)
    expect(await answer.text()).toContain('avatar_color_invalid')

    const manager = await authOf('admin@tinycld.org', 'AdminPass1234!')
    await manager.impersonate(id)
    const acting = connect({ url: syncUrl(server), auth: manager })
    onTestFinished(() => acting.close())
    await expect(
        update({ id, connection: acting }, 'users', id, { avatar_color: 'x'.repeat(21) })
    ).rejects.toMatchObject(refused('avatar_color'))
})

/** The database itself: a version of the server with no bound could have stored each value. */
function openDatabase() {
    const [path = ''] = globSync('*/db/data.sqlite', { cwd: temporary })
    // The server can write at this time, and with no `timeout` SQLite does not wait for the end of that write
    const database = new DatabaseSync(join(temporary, path), { timeout: 5_000 })
    onTestFinished(() => database.close())
    return database
}

/** What a user can store at most, in characters that are not Latin. */
const LONGEST = { crop: '🦖'.repeat(200), color: '🦖'.repeat(20), emoji: '🦖'.repeat(16) }

const STORE = `UPDATE users SET avatar_crop = @crop, avatar_color = @color, avatar_emoji = @emoji
    WHERE id = @id`

test('a wrong value that is stored already does not stop a change of another field', async () => {
    const member = await clients.signIn('member')
    const color = 'a color of an old version'
    openDatabase().prepare(STORE).run({ id: member.id, crop: null, color, emoji: null })
    await update(member, 'users', member.id, { avatar_emoji: '🦖' })
    expect(await userRow(member, member.id)).toMatchObject({
        avatar_color: color,
        avatar_emoji: '🦖',
    })
})

// A row that a version with no bound stored. No released version did.
test('a very large row that is stored already stops the list, until the user clears it or a manager disables the user', async () => {
    const member = await clients.signIn('member')
    const store = openDatabase().prepare(STORE)
    const large = { id: member.id, crop: LARGE, color: LARGE, emoji: LARGE }
    const none = { avatar_crop: null, avatar_color: null, avatar_emoji: null }

    store.run(large)
    await expect(personsFor(owner)).rejects.toMatchObject({ code: 'server_error' })
    await update(member, 'users', member.id, none)
    expect((await personsFor(owner)).map(({ id }) => id)).toContain(member.id)

    store.run(large)
    await expect(personsFor(owner)).rejects.toMatchObject({ code: 'server_error' })
    const answer = await owner.fetch(`/api/auth/admin/users/${member.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ disabled: true }),
    })
    expect(answer.status).toBe(200)
    expect((await personsFor(owner)).map(({ id }) => id)).not.toContain(member.id)
})

/** The largest `metadata`: 500 values and 16 KiB, with a text that is not Latin. Small objects take the most memory. */
function largestMetadata() {
    const jsonOf = (text: string) =>
        JSON.stringify({ text, list: Array.from({ length: 497 }, () => ({})) })
    return jsonOf(`€${'x'.repeat(16 * 1024 - Buffer.byteLength(jsonOf('€')))}`)
}

/** Stores persons with the most that each field can have, for the time of the test. It gives their ids. */
function addLargestPersons(count: number) {
    const database = openDatabase()
    // Only the auth of the server adds and deletes users, and the triggers ask these two functions
    database.function('ferrobase_auth_scope', () => 1)
    database.function('ferrobase_owner_role', () => 'owner')
    // It makes a user with the hash of a password, and so many of them take too long
    database.prepare('CREATE TEMP TABLE copy AS SELECT * FROM users WHERE id = ?').run(owner.id)
    database.exec("UPDATE copy SET email = NULL, username = NULL, role = 'member'")
    const change = database.prepare('UPDATE copy SET id = @id, name = @name')
    const add = database.prepare('INSERT INTO users SELECT * FROM copy')
    database.prepare('UPDATE copy SET metadata = ?').run(largestMetadata())
    const store = database.prepare(STORE)
    const remove = database.prepare('DELETE FROM users WHERE id = ?')
    const ids = Array.from({ length: count }, () => newId())
    database.exec('BEGIN')
    for (const [index, id] of ids.entries()) {
        // The order of the ids is not the one of the names
        change.run({ id, name: `${(index * 7) % count}`.padStart(200, '€') })
        add.run()
        store.run({ id, ...LONGEST })
    }
    database.exec('COMMIT')
    onTestFinished(() => {
        database.exec('BEGIN')
        for (const id of ids) remove.run(id)
        database.exec('COMMIT')
    })
    return ids
}

test('a list of more than one page, of persons with the longest texts, has each person one time', async () => {
    const before = await personsFor(owner)
    const ids = addLargestPersons(1_001)
    const persons = await personsFor(owner)
    expect(persons).toHaveLength(before.length + ids.length)
    expect(new Set(persons.map(({ id }) => id)).size).toBe(persons.length)
    const names = persons.map(({ name }) => name)
    expect(names).toEqual([...names].sort())
})

// The audit log reads their names in a hook of the write
test.each([
    { count: 100, texts: 'the longest texts', stored: null },
    // Rows that a version with no bound stored: a read of the whole rows takes more memory than the hook has
    { count: 10, texts: 'very large texts that are stored already', stored: LARGE },
])('one write adds $count persons with $texts to a group', async ({ count, stored }) => {
    const group = { id: newId(), name: 'Crew', description: '' }
    await insert(owner, 'user_groups', group)
    const users = addLargestPersons(count)
    if (stored !== null) {
        const store = openDatabase().prepare(STORE)
        for (const id of users) store.run({ id, crop: stored, color: stored, emoji: stored })
    }
    const seats = users.map(user => ({ id: newId(), group_id: group.id, user }))
    await owner.connection.write(
        seats.map(row => ({ op: 'insert' as const, collection: 'group_members', row }))
    )
    const written = (await rows(owner, 'group_members')).filter(
        ({ group_id }) => group_id === group.id
    )
    expect(written).toHaveLength(seats.length)
    await remove(owner, 'user_groups', group.id)
})

test('an access has a package name of 32 characters at most', async () => {
    const member = await clients.signIn('member')
    const row = (pkg: string) => ({ id: newId(), user: member.id, pkg, access: 'none' })
    await insert(owner, 'core/org_pkg_access', row('p'.repeat(32)))
    await expect(insert(owner, 'core/org_pkg_access', row('p'.repeat(33)))).rejects.toMatchObject(
        refused('pkg')
    )
    const stored = await insert(owner, 'core/org_pkg_access', row('widgets'))
    await expect(
        update(owner, 'core/org_pkg_access', stored.id, { pkg: 'p'.repeat(33) })
    ).rejects.toMatchObject(refused('pkg'))
    await update(owner, 'core/org_pkg_access', stored.id, { access: 'readonly' })
})
