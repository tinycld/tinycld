import { connect, FerrobaseError, newId, type Row } from '@ferrobase/client'
import { NAME_BYTES } from '@tinycld/core/schema/limits'
import { largeDefinition } from '@tinycld/core/server/internal/forms/fixtures/large-definitions'
import {
    type Client,
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    taken,
    testClients,
    unseen,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { DEFINITION_MAX_BYTES } from '@tinycld/core/shared/internal/lib/forms/definition-size'
import { STORAGE_LIMIT } from '@tinycld/core/shared/internal/lib/quota/storage-limit'
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest'

let server: TestServer
let clients: ReturnType<typeof testClients>

/** The row of one user, as `client` gets it. */
async function userRow(client: Client, id: string): Promise<Row> {
    const row = (await rows(client, 'users')).find(user => user.id === id)
    if (row === undefined) throw new Error(`the server gives no user ${id}`)
    return row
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

let owner: SignedInClient
let admin: SignedInClient
let member: SignedInClient
let guest: SignedInClient

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    admin = await clients.signIn('admin')
    member = await clients.signIn('member')
    guest = await clients.signIn('guest')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

describe('settings', () => {
    const renames: Row[] = [{ app: 'other' }, { name: 'renamed' }]

    test('an owner and an admin create, read, update and rename', async () => {
        for (const [role, client] of Object.entries({ owner, admin })) {
            const row = setting(`by-${role}`)
            await expect(insert(client, 'core/settings', row)).resolves.toBeDefined()
            await update(client, 'core/settings', row.id, { value: [role] })
            expect(await rows(client, 'core/settings')).toContainEqual(
                expect.objectContaining({ ...row, value: [role] })
            )
            const names = { app: `app-${role}`, name: `renamed-${role}` }
            await update(client, 'core/settings', row.id, names)
            expect(await rows(client, 'core/settings')).toContainEqual(
                expect.objectContaining({ ...row, ...names, value: [role] })
            )
        }
    })

    test('a manager updates the row of another manager', async () => {
        const row = setting('shared')
        await insert(owner, 'core/settings', row)
        await expect(
            update(admin, 'core/settings', row.id, { value: 'new' })
        ).resolves.toBeUndefined()
    })

    test('a member reads each row and writes none', async () => {
        const row = setting('read-only-for-member')
        await insert(owner, 'core/settings', row)
        expect(await rows(member, 'core/settings')).toEqual(await rows(owner, 'core/settings'))
        await expect(insert(member, 'core/settings', setting('by-member'))).rejects.toMatchObject(
            denied
        )
        for (const change of [{ value: 'new' }, ...renames]) {
            await expect(update(member, 'core/settings', row.id, change)).rejects.toMatchObject(
                denied
            )
        }
        await expect(remove(member, 'core/settings', row.id)).rejects.toMatchObject(denied)
        expect(await rows(owner, 'core/settings')).toContainEqual(expect.objectContaining(row))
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
        await insert(owner, 'core/settings', row)
        expect(await rows(guest, 'core/settings')).toEqual([])
        await expect(insert(guest, 'core/settings', setting('by-guest'))).rejects.toMatchObject(
            denied
        )
        for (const change of [{ value: 1 }, ...renames]) {
            await expect(update(guest, 'core/settings', row.id, change)).rejects.toMatchObject(
                unseen
            )
        }
        await expect(remove(guest, 'core/settings', row.id)).rejects.toMatchObject(unseen)
        expect(await rows(owner, 'core/settings')).toContainEqual(expect.objectContaining(row))
    })

    test('nobody deletes', async () => {
        const row = setting('permanent')
        await insert(owner, 'core/settings', row)
        for (const client of [owner, admin, member]) {
            await expect(remove(client, 'core/settings', row.id)).rejects.toMatchObject(denied)
        }
    })

    test('one row for each app and name', async () => {
        const row = setting('unique')
        await insert(owner, 'core/settings', row)
        await expect(insert(owner, 'core/settings', { ...row, id: newId() })).rejects.toMatchObject(
            taken
        )
        await expect(
            insert(owner, 'core/settings', { ...row, id: newId(), app: 'other' })
        ).resolves.toBeDefined()
    })

    test('no empty app or name', async () => {
        const row = setting('not-empty')
        await insert(owner, 'core/settings', row)
        for (const empty of emptyNames) {
            await expect(
                insert(owner, 'core/settings', { ...setting('other'), ...empty })
            ).rejects.toMatchObject(denied)
            await expect(update(owner, 'core/settings', row.id, empty)).rejects.toMatchObject(
                denied
            )
        }
    })
})

/** A value whose JSON has this number of bytes. An `é` has two, so a count of characters is not enough. */
const jsonOf = (bytes: number) => `é${'x'.repeat(bytes - 4)}`
const KIB = 1024
// An emoji has four bytes
const LONGEST_NAME = '🙂'.repeat(NAME_BYTES / 4)
const LONG_NAMES = [`${LONGEST_NAME}n`, 'n'.repeat(NAME_BYTES + 1)]
/** The refusal of a text above the `maxBytes` of its field. These clients do not know the schema, so it is the server's. */
const tooLongFor = (field: string) => ({ code: 'invalid_row', field })
const refusal = (reason: string, field: string) => ({ code: 'rejected', reason, field })

describe('the size of what a client stores', () => {
    const cases = [
        { address: 'core/user_preferences', limit: 16 * KIB, writer: () => member },
        { address: 'core/settings', limit: 64 * KIB, writer: () => admin },
    ]
    const rowFor = (address: string, client: Client, name: string) =>
        address === 'core/settings' ? setting(name) : preference(client.id, name)

    test.each(cases)('$address takes a value up to its limit', async ({
        address,
        limit,
        writer,
    }) => {
        const tooLarge = refusal('value_too_large', 'value')
        const client = writer()
        const row = { ...rowFor(address, client, 'large'), value: jsonOf(limit) }
        await insert(client, address, row)
        const larger = { value: jsonOf(limit + 1) }
        await expect(update(client, address, row.id, larger)).rejects.toMatchObject(tooLarge)
        await expect(
            insert(client, address, { ...rowFor(address, client, 'larger'), ...larger })
        ).rejects.toMatchObject(tooLarge)
        await update(client, address, row.id, { value: null })
    })

    test.each(cases)('$address takes an app and a name up to their limit', async ({
        address,
        writer,
    }) => {
        const client = writer()
        const row = rowFor(address, client, 'short')
        await insert(client, address, row)
        for (const field of ['app', 'name']) {
            const longest = { [field]: LONGEST_NAME }
            await insert(client, address, { ...rowFor(address, client, 'inserted'), ...longest })
            await update(client, address, row.id, longest)
            const tooLong = tooLongFor(field)
            for (const name of LONG_NAMES) {
                const long = { [field]: name }
                await expect(
                    insert(client, address, { ...rowFor(address, client, 'other'), ...long })
                ).rejects.toMatchObject(tooLong)
                await expect(update(client, address, row.id, long)).rejects.toMatchObject(tooLong)
            }
        }
    })

    // The check of the storage limit refuses a text too. A hook that reads the value before the check of the size costs a parse
    test('the size of a setting is checked before the other hooks', async () => {
        const large = { ...setting(STORAGE_LIMIT.name), value: jsonOf(64 * KIB + 1) }
        await expect(insert(admin, 'core/settings', large)).rejects.toMatchObject(
            refusal('value_too_large', 'value')
        )
        const small = { ...large, value: 'x' }
        await expect(insert(admin, 'core/settings', small)).rejects.toMatchObject(
            refusal('bad_limit', 'value')
        )
    })

    // A hook joins the stored steps and the new ones, and the check must see the result
    test('the state of the setup stays below the limit when two saves are joined', async () => {
        const stateOf = (letter: string) => ({
            startedAt: 'now',
            acknowledged: [letter.repeat(40 * KIB)],
            skipped: [],
        })
        const row = { ...setting('setup.wizard'), value: stateOf('a') }
        await insert(owner, 'core/settings', row)
        await expect(
            update(owner, 'core/settings', row.id, { value: stateOf('b') })
        ).rejects.toMatchObject(refusal('value_too_large', 'value'))
    })

    test('hidden_apps takes a name up to its limit', async () => {
        const row = { id: newId(), package: LONGEST_NAME }
        await insert(owner, 'core/hidden_apps', row)
        await remove(owner, 'core/hidden_apps', row.id)
        for (const name of LONG_NAMES) {
            await expect(
                insert(owner, 'core/hidden_apps', { id: newId(), package: name })
            ).rejects.toMatchObject(tooLongFor('package'))
        }
    })

    test('a user keeps 200 preferences, also with many in one write', async () => {
        const [client, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const address = 'core/user_preferences'
        const insertMany = (from: number, count: number) =>
            client.connection.write(
                Array.from({ length: count }, (_, index) => ({
                    op: 'insert' as const,
                    collection: address,
                    row: preference(client.id, `many-${from + index}`),
                })),
                { jsonFields: new Set(['value']) }
            )
        const tooMany = refusal('too_many_preferences', 'name')
        await insertMany(0, 100)
        await expect(insertMany(100, 101)).rejects.toMatchObject(tooMany)
        await insertMany(100, 100)
        await expect(insertMany(200, 1)).rejects.toMatchObject(tooMany)

        // At the limit, a change goes on, and a delete makes room, also in the same write
        const [first, second] = await rows(client, address)
        const id = String(first?.id)
        await update(client, address, id, { value: 'changed' })
        await remove(client, address, id)
        await insertMany(200, 1)
        await client.connection.write(
            [
                { op: 'delete', collection: address, id: String(second?.id) },
                { op: 'insert', collection: address, row: preference(client.id, 'many-201') },
            ],
            { jsonFields: new Set(['value']) }
        )
        await expect(insertMany(202, 1)).rejects.toMatchObject(tooMany)
        await insert(other, address, preference(other.id, 'many'))
    })

    test('two writes at the same time do not pass the 200 preferences together', async () => {
        const client = await clients.signIn('member')
        const address = 'core/user_preferences'
        const insertMany = (letter: string) =>
            client.connection.write(
                Array.from({ length: 101 }, (_, index) => ({
                    op: 'insert' as const,
                    collection: address,
                    row: preference(client.id, `${letter}-${index}`),
                })),
                { jsonFields: new Set(['value']) }
            )
        const ends = await Promise.allSettled([insertMany('a'), insertMany('b')])
        const refused = ends.filter(end => end.status === 'rejected')
        expect(refused).toMatchObject([{ reason: refusal('too_many_preferences', 'name') }])
        expect(await rows(client, address)).toHaveLength(101)
    })
})

describe('user_preferences', () => {
    test('each role creates, reads, updates and deletes its own row', async () => {
        for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
            const client = await clients.signIn(role)
            const row = preference(client.id, 'theme')
            await expect(insert(client, 'core/user_preferences', row)).resolves.toBeDefined()
            await update(client, 'core/user_preferences', row.id, { value: 'dark' })
            expect(await rows(client, 'core/user_preferences')).toEqual([
                expect.objectContaining({ ...row, value: 'dark' }),
            ])
            await remove(client, 'core/user_preferences', row.id)
            expect(await rows(client, 'core/user_preferences')).toEqual([])
        }
    })

    test('nobody reads or changes the row of another user', async () => {
        const row = preference(member.id, 'private')
        await insert(member, 'core/user_preferences', row)
        for (const client of [owner, admin, guest]) {
            expect(await rows(client, 'core/user_preferences')).toEqual([])
            await expect(
                update(client, 'core/user_preferences', row.id, { value: 1 })
            ).rejects.toMatchObject(unseen)
            await expect(remove(client, 'core/user_preferences', row.id)).rejects.toMatchObject(
                unseen
            )
        }
    })

    test('nobody makes a row for another user, or gives a row away', async () => {
        await expect(
            insert(member, 'core/user_preferences', preference(owner.id, 'planted'))
        ).rejects.toMatchObject(denied)
        const row = preference(member.id, 'kept')
        await insert(member, 'core/user_preferences', row)
        await expect(
            update(member, 'core/user_preferences', row.id, { user: owner.id })
        ).rejects.toMatchObject(denied)
    })

    test('one row for each user, app and name', async () => {
        const row = preference(member.id, 'unique')
        await insert(member, 'core/user_preferences', row)
        await expect(
            insert(member, 'core/user_preferences', { ...row, id: newId() })
        ).rejects.toMatchObject(taken)
        await expect(
            insert(admin, 'core/user_preferences', preference(admin.id, 'unique'))
        ).resolves.toBeDefined()
    })

    test('no empty app or name', async () => {
        const row = preference(member.id, 'not-empty')
        await insert(member, 'core/user_preferences', row)
        for (const empty of emptyNames) {
            await expect(
                insert(member, 'core/user_preferences', {
                    ...preference(member.id, 'other'),
                    ...empty,
                })
            ).rejects.toMatchObject(denied)
            await expect(
                update(member, 'core/user_preferences', row.id, empty)
            ).rejects.toMatchObject(denied)
        }
    })

    // The row of the user stays, so no cascade runs, and `hooks.offboard` of core keeps what gives no access and holds no
    // secret. `internal/offboard/offboard.test.ts` has the list of what goes and what stays
    test('the preferences of a deleted user stay, and nobody reads or changes them', async () => {
        const leaver = await clients.signIn('member')
        const row = preference(leaver.id, 'theme')
        await insert(leaver, 'core/user_preferences', row)
        await deleteUser(leaver)
        // Nobody can read the row, but its id shows that it is there
        const sameId = { ...preference(admin.id, 'same-id'), id: row.id }
        await expect(insert(admin, 'core/user_preferences', sameId)).rejects.toMatchObject(taken)
        for (const client of [owner, admin, member, guest]) {
            expect(await rows(client, 'core/user_preferences')).not.toContainEqual(
                expect.objectContaining({ id: row.id })
            )
            await expect(remove(client, 'core/user_preferences', row.id)).rejects.toMatchObject(
                unseen
            )
        }
    })
})

/** A PNG of one pixel. The server decodes it for the thumbnail, so it must be a true one. */
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
)

/** Stores a file of this user that no record holds yet, and gives its id. */
async function upload(
    client: SignedInClient,
    name: string,
    type: string,
    body: BodyInit
): Promise<string> {
    const headers = { 'Content-Type': type, 'X-File-Name': name }
    const answer = await client.fetch('/api/files', { method: 'POST', headers, body })
    expect(answer.ok).toBe(true)
    return ((await answer.json()) as { id: string }).id
}

const uploadPicture = (client: SignedInClient) => upload(client, 'me.png', 'image/png', PNG)

/** The signed URL that the server gives to this user for a file. Undefined when the user may not read it. */
async function signedUrl(client: SignedInClient, file: string): Promise<string | undefined> {
    const answer = await client.fetch('/api/files/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [file] }),
    })
    expect(answer.ok).toBe(true)
    return ((await answer.json()) as { urls: Record<string, string> }).urls[file]
}

describe('the avatar of a user', () => {
    const fields = ['avatar', 'avatar_crop', 'avatar_color', 'avatar_emoji']
    const texts = ['avatar_crop', 'avatar_color', 'avatar_emoji']

    test('each role but guest reads it, and a guest reads only the own one', async () => {
        await update(owner, 'users', owner.id, { avatar_color: 'red' })
        await update(guest, 'users', guest.id, { avatar_color: 'teal' })
        for (const client of [owner, admin, member]) {
            for (const { id } of [owner, member, guest]) {
                expect(Object.keys(await userRow(client, id))).toEqual(
                    expect.arrayContaining(fields)
                )
            }
            expect((await userRow(client, guest.id)).avatar_color).toBe('teal')
        }
        const other = await userRow(guest, owner.id)
        expect(other.avatar_color).toBeUndefined()
        for (const field of fields) expect(other).not.toHaveProperty(field)
        expect((await userRow(guest, guest.id)).avatar_color).toBe('teal')
        expect(Object.keys(await userRow(guest, guest.id))).toEqual(expect.arrayContaining(fields))
    })

    test('only the user writes the crop, the color and the emoji', async () => {
        for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
            const user = await clients.signIn(role)
            const crop = '{"x":0,"y":1,"zoom":2,"aspect":1}'
            const own = { avatar_crop: crop, avatar_color: 'pink' }
            await update(user, 'users', user.id, { ...own, avatar_emoji: '🦖' })
            expect(await userRow(user, user.id)).toMatchObject({ ...own, avatar_emoji: '🦖' })
        }
        for (const field of texts) {
            for (const client of [owner, admin, guest]) {
                await expect(
                    update(client, 'users', member.id, { [field]: 'red' })
                ).rejects.toMatchObject(denied)
            }
            await expect(
                update(member, 'users', owner.id, { [field]: 'red' })
            ).rejects.toMatchObject(denied)
            expect(await userRow(member, member.id)).toMatchObject({ [field]: null })
        }
    })

    test('the user and a manager set and clear the picture', async () => {
        const own = await uploadPicture(guest)
        await update(guest, 'users', guest.id, { avatar: own })
        expect((await userRow(guest, guest.id)).avatar).toBe(own)
        await update(guest, 'users', guest.id, { avatar: null })

        const user = await clients.signIn('member')
        for (const client of [user, owner, admin]) {
            const file = await uploadPicture(client)
            await update(client, 'users', user.id, { avatar: file })
            expect((await userRow(member, user.id)).avatar).toBe(file)
            await update(client, 'users', user.id, { avatar: null })
            expect((await userRow(member, user.id)).avatar).toBeNull()
        }
        // There is no comparison of roles: an admin removes the picture of an owner
        const file = await uploadPicture(owner)
        await update(owner, 'users', owner.id, { avatar: file })
        await update(admin, 'users', owner.id, { avatar: null })
        expect((await userRow(owner, owner.id)).avatar).toBeNull()

        for (const client of [member, guest]) {
            const mine = await uploadPicture(client)
            await expect(update(client, 'users', user.id, { avatar: mine })).rejects.toMatchObject(
                denied
            )
        }
    })

    test('it takes only an image, of at most 5 MiB', async () => {
        const invalid = { code: 'invalid_row' }
        const text = await upload(member, 'me.png', 'text/plain', 'no picture')
        await expect(update(member, 'users', member.id, { avatar: text })).rejects.toMatchObject(
            invalid
        )
        const large = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)])
        const file = await upload(member, 'me.png', 'image/png', large)
        await expect(update(member, 'users', member.id, { avatar: file })).rejects.toMatchObject(
            invalid
        )
    })

    test('who reads the field gets the picture and its thumbnail, and a guest gets none', async () => {
        const user = await clients.signIn('member')
        const file = await uploadPicture(user)
        await update(user, 'users', user.id, { avatar: file })
        for (const client of [user, owner, admin, member]) {
            const url = new URL((await signedUrl(client, file)) ?? '')
            // As `<img>` and the image loader of a device: with no token
            const picture = await fetch(`${server.url}${url.pathname}${url.search}`)
            expect(picture.headers.get('Content-Type')).toBe('image/png')
            expect((await fetch(`${server.url}${url.pathname}`)).ok).toBe(false)
            const thumb = `${server.url}${url.pathname}/thumb/256x256`
            const small = await fetch(`${thumb}${url.search}`)
            expect(small.status).toBe(200)
            expect(small.headers.get('Content-Type')).toBe('image/webp')
            expect((await fetch(thumb)).ok).toBe(false)
        }
        expect(await signedUrl(guest, file)).toBeUndefined()
        for (const path of ['', '/thumb/256x256']) {
            expect((await guest.fetch(`/api/files/${file}${path}`)).status).toBe(404)
        }
    })
})

describe('users', () => {
    test('only the user and a manager read the metadata, and no client writes it', async () => {
        for (const [client, id] of [
            [member, member.id],
            [guest, guest.id],
            [owner, member.id],
            [admin, owner.id],
        ] as const) {
            expect(await userRow(client, id)).toHaveProperty('metadata', null)
        }
        expect(await userRow(member, owner.id)).not.toHaveProperty('metadata')
        expect(await userRow(guest, owner.id)).not.toHaveProperty('metadata')
        for (const client of [owner, admin, member, guest]) {
            for (const id of [client.id, member.id]) {
                await expect(update(client, 'users', id, { metadata: {} })).rejects.toBeInstanceOf(
                    FerrobaseError
                )
                await expect(
                    update(client, 'users', id, { metadata: { any: 1 } })
                ).rejects.toMatchObject(denied)
            }
        }
        expect(await userRow(owner, member.id)).toHaveProperty('metadata', null)
    })

    // The write rules of the fields of the app must not open the fields of Ferrobase in the same row
    test('no client writes a field of Ferrobase, also not with a field of the app', async () => {
        for (const client of [owner, admin, member, guest]) {
            const builtIn: Row[] = [
                { role: client === owner ? 'member' : 'owner' },
                { name: 'Another Name' },
                { username: 'another' },
                { email: 'another@example.com' },
                { email_verified: true },
                { disabled: true },
                { superuser: true },
                { deleted: true },
            ]
            const before = await userRow(client, client.id)
            for (const change of builtIn) {
                await expect(
                    update(client, 'users', client.id, change),
                    JSON.stringify(change)
                ).rejects.toMatchObject(denied)
                await expect(
                    update(client, 'users', client.id, { avatar_color: 'orange', ...change })
                ).rejects.toMatchObject(denied)
            }
            expect(await userRow(client, client.id)).toEqual(before)
        }
        await expect(remove(owner, 'users', member.id)).rejects.toMatchObject(denied)
        const row = { id: newId(), name: 'Made By A Client' }
        await expect(insert(owner, 'users', row)).rejects.toMatchObject(denied)
    })

    // A list of people leaves the deleted ones out, and an old row still shows the name of its author
    // No client writes `metadata`: `internal/offboard/offboard.test.ts` proves that a delete clears it.
    test('of a deleted user, only the name, the avatar and the state stay', async () => {
        const leaver = await clients.signIn('member')
        await changeUser(leaver, { method: 'PATCH', body: JSON.stringify({ name: 'Ann Leaver' }) })
        const file = await uploadPicture(leaver)
        await update(leaver, 'users', leaver.id, { avatar: file, avatar_color: 'pink' })
        const before = await userRow(leaver, leaver.id)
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
            metadata: null,
            demo_package: null,
        }
        const avatar = {
            avatar: file,
            avatar_color: 'pink',
            avatar_crop: null,
            avatar_emoji: null,
        }
        // All the fields, so that a new one shows here
        const expected = [
            [owner, { ...kept, ...avatar, ...emptied }],
            [admin, { ...kept, ...avatar, ...emptied }],
            [member, { ...kept, ...avatar }],
            [guest, kept],
        ] as const
        for (const [client, row] of expected) {
            expect(await userRow(client, leaver.id)).toEqual(row)
        }
    })
})

describe('the size of the definition of a form', () => {
    const create = (definition: unknown) => {
        const id = newId()
        return insert(admin, 'core/forms', {
            id,
            host: 'core:web_form',
            name: 'Order',
            slug: `size_${id.toLowerCase()}`,
            definition: definition as Row,
            is_default: false,
            archived: false,
            position: 1,
        })
    }

    // The hook calls this one not valid, so the refusal of the size shows that no hook ran before it
    test('a definition above its limit is refused before the hooks', async () => {
        const large = { junk: 'x'.repeat(DEFINITION_MAX_BYTES) }
        await expect(create(large)).rejects.toMatchObject(tooLongFor('definition'))
    })

    test('a definition that the defaults of the hook take above its limit is refused', async () => {
        const full = largeDefinition('fields', 1.2 * DEFINITION_MAX_BYTES)
        const fields = full.fields.map(({ width, required, hidden, ...field }) => field)
        const sent = { ...full, fields }
        expect(utf8Size(JSON.stringify(sent))).toBeLessThanOrEqual(DEFINITION_MAX_BYTES)
        await expect(create(sent)).rejects.toMatchObject(tooLongFor('definition'))
    })
})

test('a connection with no valid session gets no row and writes none', async () => {
    const connection = connect({ url: syncUrl(server), auth: () => 'no-session' })
    onTestFinished(() => connection.close())
    const nobody = { id: owner.id, connection }
    await expect(rows(nobody, 'core/settings')).rejects.toMatchObject({ code: 'signed_out' })
    const signedOut = { code: 'signed_out' }
    const row = setting('by-nobody')
    await expect(insert(nobody, 'core/settings', row)).rejects.toMatchObject(signedOut)
    const changes: Row[] = [{ value: 1 }, { app: 'other' }, { name: 'renamed' }]
    for (const change of changes) {
        await expect(update(nobody, 'core/settings', row.id, change)).rejects.toMatchObject(
            signedOut
        )
    }
    await expect(remove(nobody, 'core/settings', row.id)).rejects.toMatchObject(signedOut)
})
