import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// Which hooks run at the delete of a user. "Offboard" in CONVERSION.md says it to the packages, and each package builds
// its counters, its log and its messages on it.

const SCHEMA = `
import { collection, defineSchema, json, relation, text } from '@ferrobase/client/schema'
export default defineSchema({
    notes: collection({
        fields: { title: text(), owner: relation('users', { onDelete: 'setNull', offboard: 'reassign' }) },
    }),
    seen: collection({ fields: { hook: text(), operation: text(), title: text(), caller: text() } }),
})
`
const SERVER = `
import { hooks, routes } from 'ferrobase:server'

const open = { public: true }
const saw = ({ db, user }, hook, operation, title) =>
    db.create('widgets/seen', { hook, operation, title, caller: user?.role ?? 'nobody' })
const change = record => (record.deleted ? 'a deleted user' : 'a new name')

for (const operation of ['create', 'update']) {
    hooks.before('widgets/notes', operation, async ctx => {
        await saw(ctx, 'before', operation, ctx.record.title)
    })
    hooks.after('widgets/notes', operation, async ctx => {
        await saw(ctx, 'after', operation, ctx.record.title)
    })
}
hooks.beforeCommit('widgets/notes', async ctx => {
    for (const { operation, record } of ctx.changes) await saw(ctx, 'beforeCommit', operation, record.title)
})
hooks.after('users', 'update', async ctx => {
    await saw(ctx, 'after of users', 'update', change(ctx.record))
})
hooks.before('users', 'update', async ctx => {
    await saw(ctx, 'before of users', 'update', change(ctx.record))
})
hooks.beforeCommit('users', async ctx => {
    for (const { operation, record } of ctx.changes) {
        await saw(ctx, 'beforeCommit of users', operation, change(record))
    }
})
hooks.offboard(async ({ to, db }) => {
    if (to !== null) await db.create('widgets/notes', { title: 'made by offboard', owner: to.id })
})

routes.post('/note', async (request, { admin: { db } }) => {
    await db.create('widgets/notes', await request.json())
    return Response.json(null)
}, open)
routes.post('/name', async (request, { admin: { db } }) => {
    const { id, name } = await request.json()
    await db.update('users', id, { name })
    return Response.json(null)
}, open)
routes.get('/all/:name', async (_request, { params, admin: { db } }) =>
    Response.json(await db.find('widgets/' + params.name)), open)
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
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

async function all(name: string): Promise<Row[]> {
    await server.hooks.settled()
    const answer = await fetch(`${server.url}/api/widgets/all/${name}`)
    expect(answer.status).toBe(200)
    return answer.json()
}

async function send(path: string, value: object) {
    const body = JSON.stringify(value)
    const answer = await owner.fetch(`/api/widgets/${path}`, { method: 'POST', body })
    expect(await answer.text()).toBe('null')
}

test('a delete of a user runs each after hook, and no beforeCommit hook', async () => {
    const leaver = await server.signIn({ role: 'member' })
    const heir = await server.signIn({ role: 'member' })
    await send('note', { id: newId(), title: 'of the leaver', owner: leaver.id })
    await send('name', { id: leaver.id, name: 'New Name' })
    const told = (rows: Row[]) =>
        rows.map(row => `${row.hook} ${row.operation}: ${row.title}, by ${row.caller}`).sort()
    // Each hook runs at a usual write, and knows the caller
    const before = await all('seen')
    expect(told(before)).toEqual([
        'after create: of the leaver, by owner',
        'after of users update: a new name, by owner',
        'before create: of the leaver, by owner',
        'before of users update: a new name, by owner',
        'beforeCommit create: of the leaver, by owner',
        'beforeCommit of users update: a new name, by owner',
    ])

    const answer = await owner.fetch(`/api/auth/admin/users/${leaver.id}?transferTo=${heir.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    })
    expect(answer.status).toBe(200)
    const known = new Set(before.map(({ id }) => id))
    const added = (await all('seen')).filter(({ id }) => !known.has(id))
    // The two notes are there, so a hook had something to see
    const owners = (await all('notes')).map(({ title, owner: holder }) => [title, holder])
    expect(new Map(owners as [string, string][])).toEqual(
        new Map([
            ['of the leaver', heir.id],
            ['made by offboard', heir.id],
        ])
    )
    // No beforeCommit, and no before for the row that Ferrobase gives to the heir. The after hooks know the caller of the
    // delete, and the before hook of a write of the offboard does not (G82)
    expect(told(added)).toEqual([
        'after create: made by offboard, by owner',
        'after of users update: a deleted user, by owner',
        'after update: of the leaver, by owner',
        'before create: made by offboard, by nobody',
    ])
})
