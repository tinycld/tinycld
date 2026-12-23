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
import { afterAll, beforeAll, expect, expectTypeOf, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, relation, text } from '@ferrobase/client/schema'
const all = { read: () => and(), create: () => and(), update: () => and(), delete: () => and() }
export default defineSchema({
    parts: collection({ fields: { title: text() }, rules: all }),
    tools: collection({ fields: { title: text() }, rules: all }),
    // Its guard cannot read
    broken: collection({ fields: { title: text() }, rules: all }),
    // An after hook makes a part as the user of the row
    orders: collection({ fields: { part: text(), user: relation('users') }, rules: all }),
})
`

const SERVER = `
import { hooks, reject, rpc } from 'ferrobase:server'
import { guardPackageWrites, packageAccessOf } from './pkgaccess'

guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])

const fail = () => Promise.reject(new Error('the read failed'))
const withBrokenReads = {
    guard: (address, operation, run) =>
        hooks.guard(address, operation, ({ user }) => run({ user, db: { get: fail, find: fail } })),
}
guardPackageWrites({ hooks: withBrokenReads, reject }, 'widgets', ['widgets/broken'])

rpc.define('widgets.access', ({ user, pkg }, ctx) => packageAccessOf(ctx.admin.db, user, pkg))
rpc.define('widgets.accessAsCaller', ({ user, pkg }, ctx) => packageAccessOf(ctx.db, user, pkg))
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

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: Client

beforeAll(async () => {
    app = makeScratchApp({
        'schema.ts': SCHEMA,
        'server/index.ts': SERVER,
        // A feature cannot import a file of core before G25 closes. Until then `widgets` gets a copy.
        'server/pkgaccess.ts': readFileSync(
            resolve(import.meta.dirname, 'pkgaccess/index.ts'),
            'utf8'
        ),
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

test('a read that fails refuses the write', async () => {
    const row = part()
    // Also of an owner, whom no row can lower
    for (const user of [owner, await clients.signIn('member')]) {
        await expect(insert(user, 'widgets/broken', row)).rejects.toMatchObject({
            code: 'server_error',
        })
    }
    expect(await rows(owner, 'widgets/broken')).toEqual([])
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

test('the guard runs for a write through db.as', async () => {
    const [full, none] = [await clients.signIn('member'), await clients.signIn('member')]
    await setAccess(none, 'none')
    const made: Record<string, string> = { [full.id]: newId(), [none.id]: newId() }
    for (const [user, ordered] of Object.entries(made)) {
        await insert(owner, 'widgets/orders', { id: newId(), part: ordered, user })
    }
    await server.hooks.settled()
    expect(await partOf(String(made[full.id]))).toMatchObject({ title: 'Ordered' })
    expect(await partOf(String(made[none.id]))).toBeUndefined()
})

const accessOf = (user: { id: string; role: string }, pkg = 'widgets') =>
    owner.connection.call('widgets.access', { user, pkg })

test('packageAccessOf gives the level of each role', async () => {
    const member = { id: (await clients.signIn('member')).id, role: 'member' }
    const guest = await clients.signIn('guest')
    expect(await accessOf({ id: owner.id, role: 'owner' })).toBe('full')
    expect(await accessOf(member)).toBe('full')
    expect(await accessOf({ id: guest.id, role: 'guest' })).toBe('none')
    await setAccess(guest, 'readonly')
    expect(await accessOf({ id: guest.id, role: 'guest' })).toBe('readonly')
    expect(await accessOf({ id: guest.id, role: 'guest' }, 'other')).toBe('none')
})

test('packageAccessOf gives none for a role that is empty or not known', async () => {
    const member = await clients.signIn('member')
    await setAccess(member, 'full')
    for (const role of ['', 'visitor']) {
        expect(await accessOf({ id: member.id, role }), role).toBe('none')
    }
})

test('packageAccessOf gives none for a user who is disabled or does not exist', async () => {
    const manager = await server.signIn({ role: 'owner' })
    const user = await server.signIn({ role: 'member' })
    await setAccess(user, 'full')
    const answer = await manager.fetch(`/api/auth/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ disabled: true }),
    })
    expect(answer.status, await answer.text()).toBe(200)
    for (const role of ['member', 'admin', 'owner']) {
        expect(await accessOf({ id: user.id, role }), role).toBe('none')
        expect(await accessOf({ id: newId(), role }), role).toBe('none')
    }
})

// The row that lowers the level of the other user is hidden from the caller
test('packageAccessOf with the rights of another member gives none', async () => {
    const [caller, other] = [await clients.signIn('member'), await clients.signIn('member')]
    const ask = (user: Client) =>
        caller.connection.call('widgets.accessAsCaller', {
            user: { id: user.id, role: 'member' },
            pkg: 'widgets',
        })
    expect(await ask(caller)).toBe('full')
    expect(await ask(other)).toBe('none')
})

// The server code of the test is a text, so the type check does not see its calls
test('the types take what ferrobase:server gives', () => {
    expectTypeOf<Pick<typeof ferrobase, 'hooks' | 'reject'>>().toExtend<
        Parameters<typeof guardPackageWrites>[0]
    >()
    expectTypeOf<ferrobase.ReadDb>().toExtend<Parameters<typeof packageAccessOf>[0]>()
    expectTypeOf<ferrobase.Caller>().toExtend<Parameters<typeof packageAccessOf>[1]>()
})
