import type * as ferrobase from 'ferrobase:server'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type Client,
    insert,
    remove,
    rows,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import type { guardPackageWrites, packageAccessOf } from '@tinycld/core/server/pkgaccess'
import { afterAll, beforeAll, expect, expectTypeOf, onTestFinished, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, relation, text } from '@ferrobase/client/schema'
const all = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    parts: collection({ fields: { title: text() }, rules: all }),
    tools: collection({ fields: { title: text() }, rules: all }),
    // Its guard cannot read the user
    no_users: collection({ fields: { title: text() }, rules: all }),
    // Its guard cannot read the level
    no_levels: collection({ fields: { title: text() }, rules: all }),
    // An after hook makes a part as the user of the row, with the role member
    orders: collection({ fields: { part: text(), user: relation('users') }, rules: all }),
})
`

const SERVER = `
import { hooks, reject, rpc } from 'ferrobase:server'
import { guardPackageWrites, packageAccessOf, requirePackageWrite } from './pkgaccess'

guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])

const fail = () => Promise.reject(new Error('the read failed'))
const hooksWith = broken => ({
    guard: (address, operation, run) =>
        hooks.guard(address, operation, ({ user, db }) => {
            const { get, find } = { get: (...query) => db.get(...query), find: (...query) => db.find(...query), ...broken }
            return run({ user, db: { get, find } })
        }),
})
guardPackageWrites({ hooks: hooksWith({ get: fail }), reject }, 'widgets', ['widgets/no_users'])
guardPackageWrites({ hooks: hooksWith({ find: fail }), reject }, 'widgets', ['widgets/no_levels'])

rpc.define('widgets.access', ({ user, pkg }, ctx) => packageAccessOf(ctx.admin.db, user, pkg))
rpc.define('widgets.accessAsCaller', ({ user, pkg }, ctx) => packageAccessOf(ctx.db, user, pkg))
rpc.define('widgets.makeWithCheck', async ({ id }, ctx) => {
    await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'widgets')
    // Full authority: no guard runs for it, so the line above asks for the level
    await ctx.admin.db.create('widgets/parts', { id, title: 'Made' })
})
rpc.define('widgets.makeAsCaller', async ({ id }, ctx) => {
    await ctx.db.create('widgets/parts', { id, title: 'Made' })
})
rpc.define('widgets.makeWithFullAuthority', async ({ id }, ctx) => {
    // Full authority: the test shows that no guard runs for it
    await ctx.admin.db.create('widgets/parts', { id, title: 'Made' })
})
hooks.after('widgets/orders', 'create', async ({ record, db }) => {
    await db.as({ id: record.user, role: 'member' }).create('widgets/parts', { id: record.part, title: 'Ordered' })
})
`

const noAccess = {
    code: 'rejected',
    reason: 'package_no_access',
    message: 'You do not have access to the widgets package.',
}
const readOnly = {
    code: 'rejected',
    reason: 'package_read_only',
    message: 'Your access to the widgets package is read-only.',
}

const textOf = (path: string) => readFileSync(resolve(import.meta.dirname, path), 'utf8')

function makeWidgets(entry: string): ScratchApp {
    const widgets = makeScratchApp({
        'schema.ts': SCHEMA,
        'server/index.ts': entry,
        // A feature cannot import a file of core before G25 closes. Until then `widgets` gets a copy.
        'server/pkgaccess.ts': textOf('pkgaccess/index.ts').replace(
            '@tinycld/core/shared/internal/lib/package-access',
            './package-access'
        ),
        'server/package-access.ts': textOf('../shared/internal/lib/package-access.ts'),
    })
    addPage(widgets)
    widgets.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    return widgets
}

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: Client

beforeAll(async () => {
    app = makeWidgets(SERVER)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const setAccess = (user: { id: string }, access: string, pkg = 'widgets') =>
    insert(owner, 'core/org_pkg_access', { id: newId(), user: user.id, pkg, access })

const part = () => ({ id: newId(), title: 'Bolt' })
const insertPart = (user: Client) => insert(user, 'widgets/parts', part())

async function partOf(id: string) {
    return (await rows(owner, 'widgets/parts')).find(row => row.id === id)
}

/** A create, an update and a delete, each of a part of its own, in each guarded collection. */
async function expectNoWrite(user: Client, refusal: Row) {
    for (const address of ['widgets/parts', 'widgets/tools']) {
        const stored = await insert(owner, address, part())
        const added = part()
        await expect(insert(user, address, added), address).rejects.toMatchObject(refusal)
        await expect(
            update(user, address, stored.id, { title: 'Nut' }),
            address
        ).rejects.toMatchObject(refusal)
        await expect(remove(user, address, stored.id), address).rejects.toMatchObject(refusal)
        const found = await rows(owner, address)
        expect(found).toContainEqual(expect.objectContaining(stored))
        expect(found.map(row => row.id)).not.toContain(added.id)
    }
}

async function expectEachWrite(user: Client) {
    for (const address of ['widgets/parts', 'widgets/tools']) {
        const { id } = await insert(user, address, part())
        await update(user, address, id, { title: 'Nut' })
        expect(await rows(owner, address)).toContainEqual(
            expect.objectContaining({ id, title: 'Nut' })
        )
        await remove(user, address, id)
        expect((await rows(owner, address)).map(row => row.id)).not.toContain(id)
    }
}

test('a member writes, and a row lowers the level', async () => {
    const member = await clients.signIn('member')
    await expectEachWrite(member)
    const row = await setAccess(member, 'readonly')
    await expectNoWrite(member, readOnly)
    // The level of the next write is the new one, on the same connection
    await update(owner, 'core/org_pkg_access', row.id, { access: 'none' })
    await expectNoWrite(member, noAccess)
    await update(owner, 'core/org_pkg_access', row.id, { access: 'full' })
    await expectEachWrite(member)
})

test('a guest does not write, and a row raises the level', async () => {
    const guest = await clients.signIn('guest')
    await expectNoWrite(guest, noAccess)
    const row = await setAccess(guest, 'readonly')
    await expectNoWrite(guest, readOnly)
    await update(owner, 'core/org_pkg_access', row.id, { access: 'full' })
    await expectEachWrite(guest)
    await remove(owner, 'core/org_pkg_access', row.id)
    await expectNoWrite(guest, noAccess)
})

test('an owner and an admin always write', async () => {
    for (const role of ['owner', 'admin'] as const) {
        const manager = await clients.signIn(role)
        await setAccess(manager, 'none')
        await expectEachWrite(manager)
    }
})

test('a row of another package or of another user changes nothing', async () => {
    const member = await clients.signIn('member')
    const guest = await clients.signIn('guest')
    await setAccess(member, 'none', 'other')
    await setAccess(guest, 'full', 'other')
    await setAccess(await clients.signIn('member'), 'none')
    await setAccess(await clients.signIn('guest'), 'full')
    await expectEachWrite(member)
    await expectNoWrite(guest, noAccess)
})

test('a level stops no read', async () => {
    const member = await clients.signIn('member')
    await setAccess(member, 'none')
    const stored = await insertPart(owner)
    expect(await rows(member, 'widgets/parts')).toContainEqual(expect.objectContaining(stored))
})

test('one refused record refuses the full write', async () => {
    const guest = await clients.signIn('guest')
    const open = { id: newId(), part: null, user: null }
    const closed = part()
    await expect(
        guest.connection.write([
            { op: 'insert', collection: 'widgets/orders', row: open },
            { op: 'insert', collection: 'widgets/parts', row: closed },
        ])
    ).rejects.toMatchObject(noAccess)
    expect(await rows(owner, 'widgets/orders')).not.toContainEqual(
        expect.objectContaining({ id: open.id })
    )
    expect(await partOf(closed.id)).toBeUndefined()
})

test('a user with full access writes many records at one time', async () => {
    const member = await clients.signIn('member')
    const parts = Array.from({ length: 200 }, part)
    await member.connection.write(
        parts.map(row => ({ op: 'insert', collection: 'widgets/parts', row }))
    )
    const ids = new Set((await rows(owner, 'widgets/parts')).map(row => row.id))
    expect(parts.filter(({ id }) => !ids.has(id))).toEqual([])
})

const failed = { code: 'server_error' }

test('a failed read of the user refuses the write', async () => {
    // Also of an owner, whom no row can lower
    for (const user of [owner, await clients.signIn('member')]) {
        await expect(insert(user, 'widgets/no_users', part())).rejects.toMatchObject(failed)
    }
    expect(await rows(owner, 'widgets/no_users')).toEqual([])
})

test('a failed read of the level refuses the write', async () => {
    const member = await clients.signIn('member')
    await expect(insert(member, 'widgets/no_levels', part())).rejects.toMatchObject(failed)
    expect(await rows(owner, 'widgets/no_levels')).toEqual([])
    // An owner has no level to read, so this shows that the read of the user works here
    await insert(owner, 'widgets/no_levels', part())
})

test('the guard runs for a write of server code as a user, and not with full authority', async () => {
    const guest = await clients.signIn('guest')
    const id = newId()
    await expect(guest.connection.call('widgets.makeAsCaller', { id })).rejects.toMatchObject(
        noAccess
    )
    expect(await partOf(id)).toBeUndefined()
    await guest.connection.call('widgets.makeWithFullAuthority', { id })
    expect(await partOf(id)).toMatchObject({ title: 'Made' })
})

// The hook gives each user the role member: the guard does not believe it
test('the guard runs for a write through db.as', async () => {
    const full = await clients.signIn('member')
    const none = await clients.signIn('member')
    const guest = await clients.signIn('guest')
    await setAccess(none, 'none')
    const made = new Map([full, none, guest].map(user => [user, newId()]))
    for (const [user, ordered] of made) {
        await insert(owner, 'widgets/orders', { id: newId(), part: ordered, user: user.id })
    }
    await server.hooks.settled()
    const ids = (await rows(owner, 'widgets/parts')).map(row => row.id)
    expect(ids).toContain(made.get(full))
    expect(ids).not.toContain(made.get(none))
    expect(ids).not.toContain(made.get(guest))
})

test('requirePackageWrite refuses with the reason of the level', async () => {
    const guest = await clients.signIn('guest')
    const id = newId()
    const make = () => guest.connection.call('widgets.makeWithCheck', { id })
    await expect(make()).rejects.toMatchObject(noAccess)
    const row = await setAccess(guest, 'readonly')
    await expect(make()).rejects.toMatchObject(readOnly)
    expect(await partOf(id)).toBeUndefined()
    await update(owner, 'core/org_pkg_access', row.id, { access: 'full' })
    await make()
    expect(await partOf(id)).toMatchObject({ title: 'Made' })
})

/** The `role` of `user` is what the server code says of the user, and it can be wrong. */
const accessOf = (user: { id: string; role?: string }, pkg = 'widgets') =>
    owner.connection.call('widgets.access', { user: { id: user.id, role: user.role }, pkg })

async function changeUser(id: string, change: Row) {
    const manager = await server.signIn({ role: 'owner' })
    const answer = await manager.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(change),
    })
    expect(answer.status, await answer.text()).toBe(200)
}

test('packageAccessOf gives the level of each role', async () => {
    const guest = await clients.signIn('guest')
    expect(await accessOf({ id: owner.id })).toBe('full')
    expect(await accessOf({ id: (await clients.signIn('member')).id })).toBe('full')
    expect(await accessOf({ id: guest.id })).toBe('none')
    await setAccess(guest, 'readonly')
    expect(await accessOf({ id: guest.id })).toBe('readonly')
    expect(await accessOf({ id: guest.id }, 'other')).toBe('none')
})

test('packageAccessOf does not believe a role that is wrong or old', async () => {
    const guest = await clients.signIn('guest')
    for (const role of ['owner', 'admin', 'member']) {
        expect(await accessOf({ id: guest.id, role }), role).toBe('none')
    }
    const former = await server.signIn({ role: 'admin' })
    await setAccess(former, 'readonly')
    expect(await accessOf({ id: former.id, role: 'admin' })).toBe('full')
    await changeUser(former.id, { role: 'member' })
    expect(await accessOf({ id: former.id, role: 'admin' })).toBe('readonly')
})

test('packageAccessOf gives none for a user who is disabled or does not exist', async () => {
    const user = await server.signIn({ role: 'member' })
    await setAccess(user, 'full')
    await changeUser(user.id, { disabled: true })
    expect(await accessOf({ id: user.id })).toBe('none')
    expect(await accessOf({ id: newId() })).toBe('none')
})

// The row that lowers the level of the other user is hidden from a member, and not from a manager
test('packageAccessOf with the rights of a user', async () => {
    const [member, other, closed] = [
        await clients.signIn('member'),
        await clients.signIn('member'),
        await clients.signIn('member'),
    ]
    await setAccess(closed, 'readonly')
    const ask = (caller: Client, { id }: Client) =>
        caller.connection.call('widgets.accessAsCaller', { user: { id }, pkg: 'widgets' })
    expect(await ask(member, member)).toBe('full')
    expect(await ask(member, other)).toBe('none')
    expect(await ask(member, closed)).toBe('none')
    for (const manager of [owner, await clients.signIn('admin')]) {
        expect(await ask(manager, other)).toBe('full')
        expect(await ask(manager, closed)).toBe('readonly')
    }
})

test('a server with a guard for the wrong package does not start', async () => {
    const wrong = makeWidgets(`
import { hooks, reject } from 'ferrobase:server'
import { guardPackageWrites } from './pkgaccess'
guardPackageWrites({ hooks, reject }, 'widget', ['widgets/parts'])
`)
    onTestFinished(() => wrong.remove())
    const start = startServer({ app: wrong.dir, binary: wrong.binary, env: 'test' })
    await expect(start).rejects.toThrow('the package "widget" cannot guard "widgets/parts"')
})

// The server code of the test is a text, so the type check does not see its calls
test('the types take what ferrobase:server gives', () => {
    expectTypeOf<Pick<typeof ferrobase, 'hooks' | 'reject'>>().toExtend<
        Parameters<typeof guardPackageWrites>[0]
    >()
    expectTypeOf<ferrobase.ReadDb>().toExtend<Parameters<typeof packageAccessOf>[0]>()
    expectTypeOf<ferrobase.Caller>().toExtend<Parameters<typeof packageAccessOf>[1]>()
})
