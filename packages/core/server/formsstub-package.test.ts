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
                field('lead', 'builtin', { label: 'Lead' }),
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
    const form = await createForm('formsstub:widget', field('size', 'number', { label: 'Size' }))
    const id = await createWidget({ form })
    const refusals: [Row, Row][] = [
        [{ form: 'no-such-form' }, { reason: 'unknown_form', field: 'form' }],
        [{ name: '' }, { reason: 'invalid_record', field: 'name' }],
        [{ fields: { size: 'large' } }, { reason: 'invalid_record', field: 'fields.size' }],
        [{ fields: { ghost: 1 } }, { reason: 'field_not_in_form', field: 'fields.ghost' }],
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

const WIDGET_FILES = 'formsstub/widget_files'

const PDF = { key: 'doc', kind: 'file', multiple: false, accept: [], maxSizeMb: 10 }

const fileForm = (required = false) =>
    createForm('formsstub:widget', field('doc', 'file', { ...PDF, label: 'Doc', required }))

async function upload(client: SignedInClient, body = 'a note') {
    const answer = await client.fetch('/api/files', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'note.txt' },
        body,
    })
    expect(answer.ok, `upload: ${answer.status}`).toBe(true)
    return String((await answer.json()).id)
}

/** The row of an uploaded file, with the id of the file, as the app writes it. */
const fileRow = (client: SignedInClient, widget: string, file: string, set: Row = {}) => ({
    id: file,
    widget,
    field: 'doc',
    file,
    name: 'note.txt',
    size: 6,
    uploaded_by: client.id,
    ...set,
})

/** A widget of a form with a file field, and one file in it, in one write. */
async function widgetWithFile(form: string, client = member) {
    const id = newId()
    const file = await upload(client)
    await client.connection.write(
        [
            {
                op: 'insert',
                collection: WIDGETS,
                row: { id, name: 'w', form, fields: { doc: file } },
            },
            { op: 'insert', collection: WIDGET_FILES, row: fileRow(client, id, file) },
        ],
        { jsonFields: new Set(['fields']) }
    )
    return { id, file }
}

const filesOf = async (widget: string) =>
    (await rows(member, WIDGET_FILES)).filter(row => row.widget === widget).map(row => row.id)

const sign = async (client: SignedInClient, id: string) => {
    const answer = await client.fetch('/api/files/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [id] }),
    })
    expect(answer.ok).toBe(true)
    return Object.keys((await answer.json()).urls)
}

test('a required file field takes a new record with its file in one write', async () => {
    const form = await fileForm(true)
    const { id, file } = await widgetWithFile(form)
    expect((await widgetOf(id))?.fields).toEqual({ doc: file })
    expect(await filesOf(id)).toEqual([file])
    await expect(createWidget({ form })).rejects.toMatchObject({
        reason: 'invalid_record',
        field: 'fields.doc',
    })
})

test('a user reads the file of a record that they can read, and a guest does not', async () => {
    const { file } = await widgetWithFile(await fileForm())
    const guest = await clients.signIn('guest')
    expect(await sign(owner, file)).toEqual([file])
    expect(await sign(guest, file)).toEqual([])
    expect((await guest.fetch(`/api/files/${file}`)).status).toBe(404)
    await expect(remove(guest, WIDGET_FILES, file)).rejects.toThrow()
    await expect(insert(guest, WIDGET_FILES, fileRow(guest, newId(), newId()))).rejects.toThrow()
})

test('a file of another record cannot be put in a record', async () => {
    const form = await fileForm()
    const first = await widgetWithFile(form)
    const second = await createWidget({ form })
    // Its file is attached already
    await expect(
        insert(member, WIDGET_FILES, fileRow(member, second, first.file, { id: newId() }))
    ).rejects.toMatchObject({ code: 'invalid_row' })
    // Its row cannot move, to another record or another field
    await expect(
        update(member, WIDGET_FILES, first.file, { widget: second })
    ).rejects.toMatchObject(denied)
    // The value of the field cannot name it
    for (const doc of [first.file, newId()]) {
        await expect(update(member, WIDGETS, second, { fields: { doc } })).rejects.toMatchObject({
            reason: 'invalid_file',
            field: 'fields.doc',
        })
        await expect(createWidget({ form, fields: { doc } })).rejects.toMatchObject({
            reason: 'invalid_file',
        })
    }
    expect(await filesOf(second)).toEqual([])
    expect(await filesOf(first.id)).toEqual([first.file])
})

test('the upload of another user, or a row in the name of another user, is refused', async () => {
    const id = await createWidget()
    const theirs = await upload(owner)
    await expect(insert(member, WIDGET_FILES, fileRow(member, id, theirs))).rejects.toMatchObject({
        code: 'invalid_row',
    })
    const own = await upload(member)
    await expect(
        insert(member, WIDGET_FILES, fileRow(member, id, own, { uploaded_by: owner.id }))
    ).rejects.toMatchObject(denied)
    expect(await filesOf(id)).toEqual([])
})

test('a new file takes the place of the old one in one write, and a refused write keeps the old one', async () => {
    const { id, file } = await widgetWithFile(await fileForm())
    const next = await upload(member)
    const replace = (row: Row) =>
        member.connection.write(
            [
                { op: 'insert', collection: WIDGET_FILES, row },
                { op: 'delete', collection: WIDGET_FILES, id: file },
                { op: 'update', collection: WIDGETS, id, set: { fields: { doc: next } } },
            ],
            { jsonFields: new Set(['fields']) }
        )
    await expect(
        replace(fileRow(member, id, next, { uploaded_by: owner.id }))
    ).rejects.toMatchObject(denied)
    expect(await filesOf(id)).toEqual([file])
    expect((await widgetOf(id))?.fields).toEqual({ doc: file })

    await replace(fileRow(member, id, next))
    expect(await filesOf(id)).toEqual([next])
    expect((await widgetOf(id))?.fields).toEqual({ doc: next })
    await remove(member, WIDGETS, id)
    expect(await filesOf(id)).toEqual([])
})

const invalidFile = { reason: 'invalid_file' }

test('the row of a file that the record still names cannot be deleted', async () => {
    const { id, file } = await widgetWithFile(await fileForm(true))
    await expect(remove(member, WIDGET_FILES, file)).rejects.toMatchObject(invalidFile)
    // Also in a write of the record that keeps the name
    await expect(
        member.connection.write([
            { op: 'update', collection: WIDGETS, id, set: { name: 'other' } },
            { op: 'delete', collection: WIDGET_FILES, id: file },
        ])
    ).rejects.toMatchObject(invalidFile)
    expect(await filesOf(id)).toEqual([file])
    // The whole record goes with its files
    await remove(member, WIDGETS, id)
    expect(await filesOf(id)).toEqual([])
})

test('an id that the field had as text is new to it as a file field', async () => {
    const { file } = await widgetWithFile(await fileForm())
    const asText = await createForm('formsstub:widget', field('doc', 'text', { label: 'Doc' }))
    const id = await createWidget({ form: asText, fields: { doc: file } })
    await expect(update(member, WIDGETS, id, { form: await fileForm() })).rejects.toMatchObject(
        invalidFile
    )
})

/** The write of the app for a new file of a field, from what one person saw. */
const addFile = async (widget: string, value: (file: string) => string | string[]) => {
    const file = await upload(member)
    const write = member.connection.write(
        [
            { op: 'insert', collection: WIDGET_FILES, row: fileRow(member, widget, file) },
            {
                op: 'update',
                collection: WIDGETS,
                id: widget,
                set: { fields: { doc: value(file) } },
            },
        ],
        { jsonFields: new Set(['fields']) }
    )
    return { file, write }
}

test('two writers on an empty single field leave one row', async () => {
    const id = await createWidget({ form: await fileForm() })
    const first = await addFile(id, file => file)
    await first.write
    // The second person saw the field empty too, so the write removes no row
    const second = await addFile(id, file => file)
    await expect(second.write).rejects.toMatchObject(invalidFile)
    expect(await filesOf(id)).toEqual([first.file])
})

test('two writers on a list lose no file', async () => {
    const form = await createForm(
        'formsstub:widget',
        field('doc', 'file', { ...PDF, label: 'Doc', multiple: true })
    )
    const id = await createWidget({ form })
    const first = await addFile(id, file => [file])
    await first.write
    const stale = await addFile(id, file => [file])
    await expect(stale.write).rejects.toMatchObject(invalidFile)
    const second = await addFile(id, file => [first.file, file])
    await second.write
    expect(await filesOf(id)).toEqual([first.file, second.file].sort())
})

test('a save with an old value of a list does not drop a file', async () => {
    const form = await createForm(
        'formsstub:widget',
        field('doc', 'file', { ...PDF, label: 'Doc', multiple: true })
    )
    const id = await createWidget({ form })
    const first = await addFile(id, file => [file])
    await first.write
    const second = await addFile(id, file => [first.file, file])
    await second.write
    // A form that was filled before the second file was there
    for (const doc of [[first.file], null]) {
        await expect(update(member, WIDGETS, id, { fields: { doc } })).rejects.toMatchObject({
            reason: 'invalid_file',
            field: 'fields.doc',
        })
    }
    expect((await widgetOf(id))?.fields).toEqual({ doc: [first.file, second.file] })
    // The same ids in another order, and a removal with its row, are changes of the user
    await update(member, WIDGETS, id, { fields: { doc: [second.file, first.file] } })
    await member.connection.write(
        [
            { op: 'delete', collection: WIDGET_FILES, id: first.file },
            { op: 'update', collection: WIDGETS, id, set: { fields: { doc: [second.file] } } },
        ],
        { jsonFields: new Set(['fields']) }
    )
    expect(await filesOf(id)).toEqual([second.file])
})

test('a guest writes nothing', async () => {
    const guest = await clients.signIn('guest')
    await expect(insert(guest, WIDGETS, { id: newId(), name: 'w' })).rejects.toThrow()
    await expect(insert(guest, ORDERS, { id: newId(), name: 'o' })).rejects.toThrow()
})
