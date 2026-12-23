import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    denied,
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// A column that only server code writes, as a computed total: the field write rule that no user passes. The recipe
// "Computed field" of CONVERSION.md and the hooks of a form host rely on each case here.

const SCHEMA = `
import { and, collection, defineSchema, int, or, relation, text } from '@ferrobase/client/schema'
const signedIn = { read: () => and(), create: () => and(), update: () => and() }
export default defineSchema({
    orders: collection({
        fields: { name: text(), total: int({ required: true, default: 0 }) },
        fieldRules: { total: { write: () => or() } },
        rules: signedIn,
    }),
    lines: collection({
        fields: { parent: relation('orders', { required: true }), amount: int(), via: text() },
        rules: signedIn,
    }),
})
`

const SERVER = `
import { hooks, rpc } from 'ferrobase:server'
import { eq } from '@ferrobase/client/filter'
import { fields } from './ferrobase-fields.ts'

const line = fields['widgets/lines']

// A \`before\` hook that changes the record of the write
const stamp = ({ record }) => {
    if (record.name.startsWith('stamp')) record.total = record.name.length
}
hooks.before('widgets/orders', 'create', stamp)
hooks.before('widgets/orders', 'update', stamp)

// A \`beforeCommit\` hook on the lines that writes their order with the \`db\` of the hook
hooks.beforeCommit('widgets/lines', async ({ changes, db, user }) => {
    for (const { record } of changes) {
        const found = await db.find('widgets/lines', { where: eq(line.parent, record.parent) })
        const total = found.reduce((sum, row) => sum + row.amount, 0)
        const writer = record.via === 'hook' ? db : db.as(user)
        const set = record.via === 'user-name' ? { name: 'from a line' } : { total }
        await writer.update('widgets/orders', record.parent, set)
    }
})

rpc.define('widgets.set', async ({ id, set, admin }, ctx) => {
    await (admin ? ctx.admin.db : ctx.db).update('widgets/orders', id, set)
})
// \`record\` has no \`total\` when the call gives none: a value that is \`undefined\` cannot be stored
rpc.define('widgets.make', async ({ admin, ...record }, ctx) => {
    await (admin ? ctx.admin.db : ctx.db).create('widgets/orders', { name: 'made', ...record })
})
`

const ORDERS = 'widgets/orders'
const LINES = 'widgets/lines'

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

const orderOf = async (id: string) => (await rows(member, ORDERS)).find(row => row.id === id)
const create = async (set: Row = {}) => {
    const id = newId()
    await insert(member, ORDERS, { id, name: 'w', ...set })
    return id
}
const change = (id: string, set: Row) => update(member, ORDERS, id, set)
const call = (name: string, args: Row) => member.connection.call(name, args)
const addLine = (order: string, amount: number, via = 'hook') =>
    insert(member, LINES, { id: newId(), parent: order, amount, via })

// The refusal of a write of server code has no field name. So each such test has a control: the same write of
// another column passes
const refused = { ...denied, message: expect.stringContaining('total') }

describe('a write of a client', () => {
    test('that sends the column with a new value is refused', async () => {
        await expect(create({ total: 5 })).rejects.toMatchObject(refused)
        const id = await create()
        await expect(change(id, { total: 5 })).rejects.toMatchObject(refused)
        expect((await orderOf(id))?.total).toBe(0)
    })

    test('that leaves the column out of a create is not checked', async () => {
        expect((await orderOf(await create()))?.total).toBe(0)
    })

    // For a create, "no change" is the default of the column
    test('that sends the default of the column in a create passes', async () => {
        expect((await orderOf(await create({ total: 0 })))?.total).toBe(0)
    })

    // The rule is of a change of the value, so a client can send back a row that it read
    test('that sends the present value of the column passes', async () => {
        const id = await create()
        await call('widgets.set', { id, set: { total: 7 }, admin: true })
        await change(id, { name: 'renamed', total: 7 })
        expect(await orderOf(id)).toMatchObject({ name: 'renamed', total: 7 })
        await expect(change(id, { total: 0 })).rejects.toMatchObject(refused)
    })
})

describe('a function', () => {
    test('writes the column through ctx.admin.db, and not through ctx.db', async () => {
        const id = await create()
        await call('widgets.set', { id, set: { name: 'mine' } })
        await expect(call('widgets.set', { id, set: { total: 3 } })).rejects.toMatchObject(denied)
        await call('widgets.set', { id, set: { total: 3 }, admin: true })
        expect(await orderOf(id)).toMatchObject({ name: 'mine', total: 3 })

        const made = newId()
        await expect(call('widgets.make', { id: made, total: 4 })).rejects.toMatchObject(denied)
        await call('widgets.make', { id: made, total: 4, admin: true })
        expect((await orderOf(made))?.total).toBe(4)
        const plain = newId()
        await call('widgets.make', { id: plain })
        expect((await orderOf(plain))?.total).toBe(0)
    })
})

describe('a hook in the write of a user', () => {
    test('of before writes the column with a change of the record', async () => {
        const id = await create({ name: 'stamp' })
        expect((await orderOf(id))?.total).toBe(5)
        await change(id, { name: 'stamp again' })
        expect((await orderOf(id))?.total).toBe(11)
    })

    test('of beforeCommit writes the column through its db', async () => {
        const id = await create()
        await addLine(id, 2)
        await addLine(id, 3)
        expect((await orderOf(id))?.total).toBe(5)
        // A later write of the client does not put the value back
        await change(id, { name: 'renamed' })
        expect((await orderOf(id))?.total).toBe(5)
    })

    test('cannot write the column through db.as(user)', async () => {
        const id = await create()
        await addLine(id, 2, 'user-name')
        expect((await orderOf(id))?.name).toBe('from a line')
        await expect(addLine(id, 2, 'user')).rejects.toMatchObject(denied)
        expect((await orderOf(id))?.total).toBe(0)
    })
})
