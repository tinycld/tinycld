import { newId, type Row } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import {
    denied,
    insert,
    remove,
    rows,
    type SignedInClient,
    taken,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeFixtureApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The server of the package `tests/fixtures/packages/formsstub`, as it is written: the example of a package with form
// hosts. The checks of a value are in `internal/forms/host-hooks.test.ts`; here is that the package binds them, and what
// only the package can do.

const WIDGETS = 'formsstub/widgets'
const ORDERS = 'formsstub/orders'
const LINES = 'formsstub/order_lines'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let member: SignedInClient

beforeAll(async () => {
    app = makeFixtureApp('formsstub')
    addPage(app)
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
    clients = testClients(server)
    owner = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const widgetOf = async (id: string) => (await rows(member, WIDGETS)).find(row => row.id === id)
const orderOf = async (id: string) => (await rows(member, ORDERS)).find(row => row.id === id)

const createWidget = async (set: Row = {}) => {
    const id = newId()
    await insert(member, WIDGETS, { id, name: 'w', ...set })
    return id
}

const field = (key: string, kind: string, more: Row = {}) => ({
    key,
    kind,
    page: 'main',
    label: key,
    width: 'full',
    required: false,
    hidden: false,
    ...more,
})

const createForm = async (host: string, ...custom: Row[]) => {
    const form = {
        id: newId(),
        host,
        name: 'Special',
        slug: `special_${newId().toLowerCase()}`,
        definition: {
            version: 1,
            pages: [{ key: 'main', title: 'Widget' }],
            fields: [
                field('name', 'builtin', { label: 'Name', required: true }),
                field('notes', 'builtin', { label: 'Notes' }),
                field('due', 'builtin', { label: 'Due' }),
                ...custom,
            ],
            rules: [],
            defaults: {},
            submit: { required: [] },
        },
        is_default: false,
        archived: false,
        position: 1,
    }
    await insert(owner, 'core/forms', form)
    return form.id
}

test('a widget with no form gets the default form of its host', async () => {
    const id = await createWidget()
    const { form } = (await widgetOf(id)) ?? {}
    expect(await rows(member, 'core/forms')).toContainEqual(
        expect.objectContaining({ id: form, host: 'formsstub:widget', is_default: true })
    )
})

test('a client write that breaks a check of the form is refused', async () => {
    const form = await createForm(
        'formsstub:widget',
        field('size', 'number', { label: 'Size' }),
        field('who', 'user', { label: 'Who', multiple: false })
    )
    const id = await createWidget({ form })
    const refusals: [Row, Row][] = [
        [{ form: 'no-such-form' }, { reason: 'unknown_form', field: 'form' }],
        [{ name: '' }, { reason: 'invalid_record', field: 'name' }],
        [{ fields: { size: 'large' } }, { reason: 'invalid_record', field: 'fields.size' }],
        [{ fields: { ghost: 1 } }, { reason: 'field_not_in_form', field: 'fields.ghost' }],
        [{ fields: { who: newId() } }, { reason: 'unknown_user', field: 'fields.who' }],
    ]
    for (const [set, refusal] of refusals) {
        await expect(createWidget({ form, ...set })).rejects.toMatchObject(refusal)
        await expect(update(member, WIDGETS, id, set)).rejects.toMatchObject(refusal)
    }
    await expect(remove(owner, 'core/forms', form)).rejects.toMatchObject(taken)
})

const lineOf = (order: string, position: number, set: Row = {}) => ({
    id: newId(),
    parent: order,
    position,
    item: 'widget',
    qty: 2,
    rate: 5,
    ...set,
})

/** An order with its lines, in one write, as the app does it. */
async function createOrder(...lines: Row[]) {
    const id = newId()
    const given = lines.map((set, position) => lineOf(id, position, set))
    await member.connection.write([
        { op: 'insert', collection: ORDERS, row: { id, name: 'o' } },
        ...given.map(row => ({ op: 'insert' as const, collection: LINES, row })),
    ])
    return { id, lines: given.map(line => line.id) }
}

test('the server computes the amount of a line and the subtotal of its order', async () => {
    const { id, lines } = await createOrder({}, { qty: 1, rate: 7.5, amount: 1000 })
    expect((await orderOf(id))?.subtotal).toBe(17.5)

    await update(member, LINES, lines[0] ?? '', { qty: 3 })
    expect((await orderOf(id))?.subtotal).toBe(22.5)
    await remove(member, LINES, lines[1] ?? '')
    expect((await orderOf(id))?.subtotal).toBe(15)
    // The lines of a deleted order go with it
    await remove(member, ORDERS, id)
    expect(await orderOf(id)).toBeUndefined()
})

// The test that each host with a computed column over rows must have: core cannot see the field rule
test('a client cannot set the subtotal', async () => {
    await expect(
        insert(member, ORDERS, { id: newId(), name: 'o', subtotal: 999 })
    ).rejects.toMatchObject(denied)
    const { id } = await createOrder({})
    await expect(update(member, ORDERS, id, { subtotal: 999 })).rejects.toMatchObject(denied)
    await expect(update(owner, ORDERS, id, { subtotal: 999 })).rejects.toMatchObject(denied)
    expect((await orderOf(id))?.subtotal).toBe(10)
})

test('a line with a required cell left empty is refused, and nothing of its order is stored', async () => {
    const before = (await rows(member, ORDERS)).length
    await expect(createOrder({}, { item: '' })).rejects.toMatchObject({ reason: 'invalid_line' })
    expect(await rows(member, ORDERS)).toHaveLength(before)
})

test('a guest writes nothing', async () => {
    const guest = await clients.signIn('guest')
    await expect(insert(guest, WIDGETS, { id: newId(), name: 'w' })).rejects.toThrow()
    await expect(insert(guest, ORDERS, { id: newId(), name: 'o' })).rejects.toThrow()
})
