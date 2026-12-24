import { newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The server code of a package writes preferences too. `schema.test.ts` has the limits for a client.

const SCHEMA = `
import { and, collection, defineSchema, int, text } from '@ferrobase/client/schema'
export default defineSchema({
    notes: collection({
        fields: { place: text(), name: text(), size: int() },
        rules: { read: () => and(), create: () => and() },
    }),
})
`

const SERVER = `
import { hooks, rpc } from 'ferrobase:server'

const PREFERENCES = 'core/user_preferences'
const rowOf = (user, name, size = 1) => ({ user, app: 'widgets', name, value: 'x'.repeat(size) })
const keep = (db, user, { name, size }) => db.create(PREFERENCES, rowOf(user.id, name, size))

hooks.before('widgets/notes', 'create', async ({ record, db, user }) => {
    if (record.place === 'before') await keep(db, user, record)
})
hooks.beforeCommit('widgets/notes', async ({ changes, db, user }) => {
    for (const { record } of changes) {
        if (record?.place === 'beforeCommit') await keep(db, user, record)
    }
})
rpc.define('widgets.fill', async ({ user, count }, { admin }) => {
    await admin.db.transaction(async tx => {
        for (let index = 0; index < count; index += 1) await tx.create(PREFERENCES, rowOf(user, 'n' + index))
    })
})
// Only server code can give a preference to another user
rpc.define('widgets.give', async ({ from, to }, { admin }) => {
    const { id } = await admin.db.create(PREFERENCES, rowOf(from, 'given'))
    await admin.db.update(PREFERENCES, id, { user: to })
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let member: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const PREFERENCES = 'core/user_preferences'

const PLACES = ['before', 'beforeCommit']
test.each(PLACES)('a `%s` hook of a package writes a preference', async place => {
    await insert(member, 'widgets/notes', { id: newId(), place, name: place, size: 10 })
    const found = await rows(member, PREFERENCES)
    expect(found.filter(({ name }) => name === place)).toMatchObject([{ value: 'x'.repeat(10) }])
})

test('the largest size is also for the server code of a package', async () => {
    const note = { id: newId(), place: 'beforeCommit', name: 'large', size: 16 * 1024 }
    await expect(insert(member, 'widgets/notes', note)).rejects.toMatchObject({
        code: 'rejected',
        reason: 'value_too_large',
    })
})

test('the 200 preferences are also for server code, and for a change of the user', async () => {
    const [full, other] = [await clients.signIn('member'), await clients.signIn('member')]
    const tooMany = { code: 'rejected', reason: 'too_many_preferences' }
    const call = (name: string, args: Record<string, string | number>) =>
        full.connection.call(name, args)
    await expect(call('widgets.fill', { user: full.id, count: 201 })).rejects.toMatchObject(tooMany)
    await call('widgets.fill', { user: full.id, count: 200 })
    expect(await rows(full, PREFERENCES)).toHaveLength(200)
    const give = { from: other.id, to: full.id }
    await expect(call('widgets.give', give)).rejects.toMatchObject(tooMany)
    expect(await rows(full, PREFERENCES)).toHaveLength(200)
})
