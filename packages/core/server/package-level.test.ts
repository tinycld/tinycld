// The level of a user in a package, for the reads and for the writes of a peer. `widgets` is a fictional package. Its
// peers are Rust packages of Ferrobase: `mailproto`, whose rules are its own, and `dav`, which serves the rows of
// `widgets` with the rules of `widgets`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const MANIFEST = `
import { defineManifest } from '@ferrobase/client/manifest'
export default defineManifest({
    name: 'widgets',
    version: '1.0.0',
    description: 'Widgets',
    peerVersions: { ferrobase: '>=0.0.1 <1', core: '>=1.0.0 <2', dav: '>=0.0.1 <1', mailproto: '>=0.0.1 <1' },
})
`

const SCHEMA = `
import { and, bool, collection, defineSchema, eq, file, or, relation, text, user } from '@ferrobase/client/schema'
import { mayReadPackage } from './schema/package-level'

const own = row => eq(row.owner, user.id)
export default defineSchema({
    // Its rule names a package that is not installed
    strays: collection({
        fields: { owner: relation('users', { required: true }) },
        rules: { read: row => and(own(row), mayReadPackage('gadgets')), create: own },
    }),
    items: collection({
        fields: {
            name: text({ required: true }),
            parent: relation('items', { onDelete: 'cascade' }),
            is_folder: bool(),
            file: file({ maxBytes: 1_000_000 }),
            owner: relation('users', { required: true }),
        },
        indexes: [{ fields: ['parent'] }, { fields: ['owner'] }],
        rules: {
            read: row => and(own(row), mayReadPackage('widgets')),
            // The owner of the app makes an item for a person who cannot write
            create: row => or(own(row), eq(user.role, 'owner')),
            update: own,
            delete: own,
        },
    }),
})
`

const SERVER = `
import { hooks, jobs, log, newId, push, registries, reject, routes } from 'ferrobase:server'
import { bindNotifications } from '@tinycld/core/server/notify'
import { provideNotificationKinds } from '@tinycld/core/server/notify/registry'
import { guardPackageWrites } from '@tinycld/core/server/pkgaccess'

provideNotificationKinds('widgets', [
    { package: 'widgets', type: 'widgets_ready', access: 'self', isMutable: true },
])
const notifications = bindNotifications({ jobs, log, newId, push }, 'widgets')

routes.post('/notify', async request => {
    const { users, title } = await request.json()
    await notifications.notifyUsers(users, { type: 'widgets_ready', title })
    return Response.json({})
})

routes.get('/names', async (_request, { db }) =>
    Response.json((await db.find('widgets/items', { fields: ['name'], limit: 100 })).map(item => item.name))
)

registries.provide('dav.files', {
    name: 'widgets',
    items: { collection: 'widgets/items', parent: 'parent', name: 'name', folder: 'is_folder', file: 'file', owner: 'owner' },
})
guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/items'], { ofPeers: ['mailproto/folders'] })
`

const LEVEL_RULE = join(import.meta.dirname, '../schema/package-level.ts')

const noAccess = { code: 'rejected', reason: 'package_no_access' }
const readOnly = { code: 'rejected', reason: 'package_read_only' }

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({
        'manifest.ts': MANIFEST,
        'schema.ts': SCHEMA,
        'schema/package-level.ts': readFileSync(LEVEL_RULE, 'utf8'),
        'server/index.ts': SERVER,
    })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const levelRows = new Map<string, string>()

async function setAccess(user: Client, access: string) {
    const known = levelRows.get(user.id)
    if (known !== undefined) return update(owner, 'core/org_pkg_access', known, { access })
    const id = newId()
    await insert(owner, 'core/org_pkg_access', { id, user: user.id, pkg: 'widgets', access })
    levelRows.set(user.id, id)
}

const itemOf = (user: Client, name: string) => ({
    id: newId(),
    name,
    is_folder: true,
    owner: user.id,
})

/** A mailbox that `user` owns, so each rule of `mailproto` lets them write a folder. */
async function mailboxOf(user: Client) {
    const mailbox = newId()
    await insert(owner, 'mailproto/mailboxes', { id: mailbox, kind: 'shared', name: mailbox })
    await insert(owner, 'mailproto/members', { id: newId(), mailbox, user: user.id, role: 'owner' })
    return mailbox
}

/** A user with an item that the owner of the app made, and with no row of a level unless `level` names one. */
async function userWith(role: 'owner' | 'admin' | 'member' | 'guest', level?: string) {
    const user = await clients.signIn(role)
    const item = itemOf(user, `of ${user.id}`)
    await insert(owner, 'widgets/items', item)
    const mailbox = role === 'guest' ? null : await mailboxOf(user)
    if (level !== undefined) await setAccess(user, level)
    return { user, item, mailbox }
}

const folder = (mailbox: string | null) => ({ id: newId(), mailbox, name: newId() })

const namesOf = async (user: Client) => (await rows(user, 'widgets/items')).map(row => row.name)

/** A DAV client of the user, with an app password as a file client has one. */
async function davOf(user: SignedInClient) {
    const me = await (await user.fetch('/api/auth/me')).json()
    const made = await user.fetch('/api/auth/app-passwords', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Files', scopes: ['dav'] }),
    })
    const { password } = await made.json()
    expect(password, `the app password: ${made.status}`).toBeTruthy()
    const authorization = `Basic ${btoa(`${me.user.email}:${password}`)}`
    return async (method: string, path = '', headers: Record<string, string> = {}) => {
        const answer = await server.fetch(`/dav/files/${user.id}/widgets/${path}`, {
            method,
            headers: { authorization, ...headers },
        })
        return { status: answer.status, text: await answer.text() }
    }
}

// With no row the rules of the package decide the reads, as for a person whom someone shared a record with
describe('with no row of a level', () => {
    test('a member reads and writes', async () => {
        const { user, item } = await userWith('member')
        const dav = await davOf(user)

        expect(await namesOf(user)).toContain(item.name)
        expect((await dav('PROPFIND', '', { depth: '1' })).text).toContain(item.name)
        await update(user, 'widgets/items', item.id, { name: 'Renamed' })
    })

    test('a guest reads what the rules give, and writes nothing', async () => {
        const { user, item } = await userWith('guest')
        const dav = await davOf(user)

        expect(await namesOf(user)).toContain(item.name)
        expect((await dav('PROPFIND', '', { depth: '1' })).text).toContain(item.name)
        await expect(
            update(user, 'widgets/items', item.id, { name: 'Other' })
        ).rejects.toMatchObject(noAccess)
        await expect(insert(user, 'widgets/items', itemOf(user, newId()))).rejects.toMatchObject(
            noAccess
        )
        expect((await dav('MKCOL', 'new-folder')).status).toBe(403)
    })
})

test('a guest with the level full reads and writes', async () => {
    const { user, item } = await userWith('guest', 'full')
    expect(await namesOf(user)).toContain(item.name)
    await update(user, 'widgets/items', item.id, { name: 'Renamed by a guest' })
    expect(await namesOf(user)).toContain('Renamed by a guest')
})

describe.each(['member', 'guest'] as const)('a %s', role => {
    test('with the level none reads nothing by sync and by DAV, and writes nothing', async () => {
        const { user, item } = await userWith(role, 'full')
        const dav = await davOf(user)
        expect(await namesOf(user)).toContain(item.name)
        expect((await dav('PROPFIND', '', { depth: '1' })).text).toContain(item.name)
        await setAccess(user, 'none')

        expect(await namesOf(user)).toEqual([])
        // The read of server code for the caller
        expect(await (await user.fetch('/api/widgets/names')).json()).toEqual([])
        const listed = await dav('PROPFIND', '', { depth: '1' })
        expect(listed.status).toBe(207)
        expect(listed.text).not.toContain(item.name)
        expect((await dav('PROPFIND', encodeURIComponent(item.name), { depth: '0' })).status).toBe(
            404
        )
        await expect(insert(user, 'widgets/items', itemOf(user, newId()))).rejects.toMatchObject(
            noAccess
        )
        expect((await dav('MKCOL', 'new-folder')).status).toBe(403)
    })

    test('with the level readonly reads, and writes nothing', async () => {
        const { user, item } = await userWith(role)
        const dav = await davOf(user)
        await setAccess(user, 'readonly')

        expect(await namesOf(user)).toContain(item.name)
        expect((await dav('PROPFIND', '', { depth: '1' })).text).toContain(item.name)
        await expect(
            update(user, 'widgets/items', item.id, { name: 'Other' })
        ).rejects.toMatchObject(readOnly)
        expect((await dav('MKCOL', 'new-folder')).status).toBe(403)
    })
})

// A screen that is open must not keep the rows
test('an open live query loses its rows when the level becomes none', async () => {
    const { user, item } = await userWith('member')
    const shown = new Set<string>()
    const end = user.connection.subscribe(
        'widgets/items',
        { where: null },
        {
            onSnapshot(found) {
                shown.clear()
                for (const row of found) shown.add(String(row.id))
            },
            onDelta() {},
            onInsert: row => shown.add(String(row.id)),
            onUpdate() {},
            onDelete: id => shown.delete(id),
            onError(error) {
                throw error
            },
        }
    )
    await vi.waitFor(() => expect([...shown]).toContain(item.id))

    await setAccess(user, 'none')
    await vi.waitFor(() => expect([...shown]).toEqual([]))

    await setAccess(user, 'full')
    await vi.waitFor(() => expect([...shown]).toContain(item.id))
    end()
})

// `gadgets` is not installed: the term reads the rows of the name that it gets, and asks no list of the packages
test('the level none of one package leaves the other readable', async () => {
    const { user, item } = await userWith('member')
    await insert(user, 'widgets/strays', { id: newId(), owner: user.id })
    const level = { id: newId(), user: user.id, pkg: 'gadgets', access: 'none' }

    await insert(owner, 'core/org_pkg_access', level)
    expect(await rows(user, 'widgets/strays')).toHaveLength(0)
    expect(await namesOf(user)).toContain(item.name)

    await remove(owner, 'core/org_pkg_access', level.id)
    await setAccess(user, 'none')
    expect(await namesOf(user)).toEqual([])
    expect(await rows(user, 'widgets/strays')).toHaveLength(1)
})

test('the level none refuses the bytes of a file', async () => {
    const { user } = await userWith('member')
    const uploaded = await user.fetch('/api/files', {
        method: 'POST',
        headers: { 'content-type': 'text/plain', 'x-file-name': 'plan.txt' },
        body: 'the plan',
    })
    const { id: file } = await uploaded.json()
    const name = `plan-${user.id}.txt`
    await insert(user, 'widgets/items', { ...itemOf(user, name), is_folder: false, file })
    const dav = await davOf(user)
    const signed = async () => {
        const answer = await user.fetch('/api/files/sign', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids: [file] }),
        })
        return (await answer.json()).urls as Record<string, string>
    }
    expect((await user.fetch(`/api/files/${file}`)).status).toBe(200)
    expect((await dav('GET', name)).text).toBe('the plan')
    const before = (await signed())[file]
    expect(before).toBeTruthy()

    await setAccess(user, 'none')

    expect((await user.fetch(`/api/files/${file}`)).status).toBe(404)
    expect(await signed()).toEqual({})
    expect((await dav('GET', name)).status).toBe(404)
    // A URL from before stays valid until its end (CONVERSION.md, "The reads")
    const url = new URL(before ?? '')
    expect((await server.fetch(`${url.pathname}${url.search}`)).status).toBe(200)
})

// A guest with no row hears of it, as a guest with no row reads what is shared with them
test('a user with the level none gets no notification of the package', async () => {
    const people = [
        await userWith('member', 'none'),
        await userWith('guest', 'none'),
        await userWith('member', 'readonly'),
        await userWith('guest'),
        await userWith('admin', 'none'),
    ].map(({ user }) => user)

    const title = 'Ready'
    const sent = await owner.fetch('/api/widgets/notify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ users: people.map(({ id }) => id), title }),
    })
    expect(sent.status).toBe(200)
    await server.jobs.idle()

    const titles = await Promise.all(
        people.map(async user => (await rows(user, 'core/notifications')).map(row => row.title))
    )
    expect(titles).toEqual([[], [], [title], [title], [title]])
})

// The server code of a package calls this at its load, so an error here stops the server
test.each([
    'core/users',
    'core/org_pkg_access',
    'users',
    'widgets/items',
])('the guard refuses %s in ofPeers', address => {
    const server = { hooks: { guard() {} }, reject: (_: string, text: string) => new Error(text) }
    const guard = () => guardPackageWrites(server, 'widgets', [], { ofPeers: [address] })
    expect(guard).toThrow('cannot guard')
})

test.each(['owner', 'admin'] as const)('the row of none does not lock out an %s', async role => {
    const { user, item } = await userWith(role, 'none')
    expect(await namesOf(user)).toContain(item.name)
    await update(user, 'widgets/items', item.id, { name: `Renamed ${role}` })
    expect(await namesOf(user)).toContain(`Renamed ${role}`)
})

describe('a collection of a peer', () => {
    test.each([
        ['readonly', readOnly],
        ['none', noAccess],
    ])('refuses a write of a member with the level %s', async (level, refusal) => {
        const { user, mailbox } = await userWith('member')
        const before = folder(mailbox)
        await insert(user, 'mailproto/folders', before)
        await setAccess(user, level)

        await expect(insert(user, 'mailproto/folders', folder(mailbox))).rejects.toMatchObject(
            refusal
        )
        await expect(
            update(user, 'mailproto/folders', before.id, { name: 'Other' })
        ).rejects.toMatchObject(refusal)
        await expect(remove(user, 'mailproto/folders', before.id)).rejects.toMatchObject(refusal)
    })

    test('takes a write of an admin with the level none', async () => {
        const { user, mailbox } = await userWith('admin', 'none')
        await insert(user, 'mailproto/folders', folder(mailbox))
    })

    // Its rules are its own, so the level none hides nothing there (G220)
    test('is still read with the level none', async () => {
        const { user, mailbox } = await userWith('member')
        await insert(user, 'mailproto/folders', folder(mailbox))
        await setAccess(user, 'none')
        expect((await rows(user, 'mailproto/folders')).length).toBeGreaterThan(0)
    })
})
