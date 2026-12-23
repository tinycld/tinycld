import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// A package cannot import a file of core before G25 closes, so the server code of core in the copy of the app is the
// package `formsstub` here: its collections are in the schema of core, and it binds the hooks to them.
const SCHEMA = `
import { and, collection, file, int, json, relation, text } from '@ferrobase/client/schema'

const signedIn = { read: () => and(), create: () => and(), update: () => and() }

export const formsstub = {
    formsstub_widgets: collection({
        fields: {
            name: text(),
            total: int({ required: true, default: 0 }),
            form: relation('forms', { onDelete: 'restrict' }),
            fields: json<Record<string, unknown>>(),
        },
        rules: signedIn,
    }),
    formsstub_files: collection({
        fields: {
            widget: relation('formsstub_widgets', { required: true, onDelete: 'cascade' }),
            field: text({ required: true }),
            file: file(),
            size: int(),
            name: text(),
            uploaded_by: relation('users', { onDelete: 'setNull' }),
        },
        rules: signedIn,
    }),
}
`

const PROBE = `
import { hooks, jobs, log, reject, rpc } from 'ferrobase:server'
import { formHostHooks, hostRecordFiles, provideFormHost, publicFormDefinition } from '@tinycld/core/server/forms'

const host = provideFormHost({
    key: 'formsstub:widget',
    label: 'Widget',
    collection: 'core/formsstub_widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'name', 'total', 'form', 'fields'],
    builtin: [
        { key: 'name', label: 'Name', kind: 'text', storage: 'column', required: true },
        {
            key: 'lines',
            label: 'Lines',
            kind: 'table',
            storage: 'rows',
            columns: [{ key: 'amount', label: 'Amount', kind: 'number' }],
        },
        {
            key: 'total',
            label: 'Total',
            kind: 'computed',
            storage: 'column',
            expression: { sumOf: [{ var: 'lines' }, 'amount'] },
        },
    ],
    collaborative: { fragment: 'w/{record}/{key}.{format}' },
    files: {
        collection: 'core/formsstub_files',
        recordColumn: 'widget',
        fieldColumn: 'field',
        sizeColumn: 'size',
        uploaderColumn: 'uploaded_by',
    },
})

const widget = formHostHooks({ reject, log }, host)
hooks.before('core/formsstub_widgets', 'create', widget.create)
hooks.before('core/formsstub_widgets', 'update', widget.update)

// A write with no user. A write of a function has its caller as \`user\`, also through \`ctx.admin.db\`
jobs.define('probe-update', async ({ payload, db }) => {
    await db.update('core/formsstub_widgets', payload.id, payload.set)
})
rpc.define('core.probeUpdate', async (payload) => {
    await jobs.enqueue('probe-update', payload)
})
// What no write can store: a definition that a version of the app cannot read
rpc.define('core.probeBreak', async ({ id }, ctx) => {
    await ctx.admin.db.sql\`UPDATE core_forms SET definition = '"broken"' WHERE id = \${id}\`
})
rpc.define('core.probeRead', async ({ form, record }, ctx) => ({
    form: await publicFormDefinition(ctx.admin.db, form),
    files: await hostRecordFiles(ctx.admin.db, host, record),
}))
`

const HOST = 'formsstub:widget'
const WIDGETS = 'core/formsstub_widgets'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient
let member: SignedInClient

function edit(path: string, change: (text: string) => string) {
    const file = join(app.dir, 'packages/core', path)
    writeFileSync(file, change(readFileSync(file, 'utf8')))
}

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    writeFileSync(join(app.dir, 'packages/core/schema/formsstub.ts'), SCHEMA)
    edit('schema.ts', text =>
        text
            .replace(
                'import { forms }',
                "import { formsstub } from './schema/formsstub'\nimport { forms }"
            )
            .replace('...forms', '...forms, ...formsstub')
    )
    app.run(['migrate', 'generate', '--package', 'core', '--name', 'formsstub'])
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    edit('server/index.ts', text => `${text}import './probe'\n`)
    // For the raw write of the probe
    edit('manifest.ts', text =>
        text.replace(
            "server: 'server/index.ts',",
            "server: 'server/index.ts',\n    capabilities: { sql: true },"
        )
    )
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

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
const builtins = [
    field('name', 'builtin', { label: 'Name', required: true }),
    field('lines', 'builtin', { label: 'Lines' }),
    field('total', 'builtin', { label: 'Total' }),
]
const definition = {
    version: 1,
    pages: [{ key: 'main', title: 'Order' }],
    fields: [
        ...builtins,
        field('size', 'number', { label: 'Size' }),
        field('body', 'markdown', { collaborative: true }),
        field('who', 'user', { label: 'Who', multiple: false }),
        field('twice', 'computed', { decimals: 0, expression: { mul: [{ var: 'total' }, 2] } }),
    ],
    rules: [],
    defaults: {},
    submit: { required: [] },
}

const createForm = async (set: Row = {}) => {
    const form = {
        id: newId(),
        host: HOST,
        name: 'Order',
        slug: `order_${newId().toLowerCase()}`,
        definition,
        is_default: false,
        archived: false,
        position: 1,
        ...set,
    }
    await insert(owner, 'core/forms', form)
    return form.id
}

const widgetOf = async (id: string) => (await rows(owner, WIDGETS)).find(row => row.id === id)

const create = async (set: Row = {}) => {
    const id = newId()
    await insert(member, WIDGETS, { id, name: 'w', ...set })
    return id
}

const change = (id: string, set: Row) => update(member, WIDGETS, id, set)
const call = (name: string, args: Row) => owner.connection.call(name, args)
/** A write with full authority and no user. */
async function serverChange(id: string, set: Row) {
    await call('core.probeUpdate', { id, set })
    await server.jobs.idle()
}
/** An owner deletes the account. */
async function leave({ id, connection }: SignedInClient) {
    // The end of the session is an error of an open connection
    connection.close()
    const answer = await owner.fetch(`/api/auth/admin/users/${id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

const refused = (reason: string, fieldName: string) => ({ reason, field: fieldName })

let form: string

beforeAll(async () => {
    form = await createForm()
})

describe('the form of a record', () => {
    test('a record with no form gets the default form', async () => {
        const id = await create()
        const { form: assigned } = (await widgetOf(id)) ?? {}
        expect(await rows(owner, 'core/forms')).toContainEqual(
            expect.objectContaining({ id: assigned, host: HOST, is_default: true })
        )
    })

    test('a form of another host, or no form, is refused', async () => {
        const { form: other } = (await owner.connection.call('core.ensureDefaultForm', {
            host: 'core:web_form',
        })) as { form: string }
        for (const unknown of [other, newId()]) {
            await expect(create({ form: unknown })).rejects.toMatchObject(
                refused('unknown_form', 'form')
            )
        }
    })

    test('a record is checked against its form', async () => {
        await expect(create({ form, fields: { size: 'big' } })).rejects.toMatchObject({
            ...refused('invalid_record', 'fields.size'),
            message: expect.stringContaining('Size must be a number'),
        })
        await expect(create({ form, name: '' })).rejects.toMatchObject(
            refused('invalid_record', 'name')
        )
        const id = await create({ form, fields: { size: 2 } })
        await expect(change(id, { name: '' })).rejects.toMatchObject(
            refused('invalid_record', 'name')
        )
    })
})

describe('a person field', () => {
    test('refuses an id that no user has, and a user who left', async () => {
        await expect(create({ form, fields: { who: newId() } })).rejects.toMatchObject(
            refused('unknown_user', 'fields.who')
        )
        const leaving = await clients.signIn('member')
        const id = await create({ form, fields: { who: leaving.id } })
        await leave(leaving)
        await expect(create({ form, fields: { who: leaving.id } })).rejects.toMatchObject(
            refused('unknown_user', 'fields.who')
        )
        // The old record keeps its person
        await change(id, { name: 'renamed', fields: { who: leaving.id, size: 1 } })
        expect((await widgetOf(id))?.fields).toMatchObject({ who: leaving.id, size: 1 })
    })
})

describe('the text of an editor room', () => {
    test('is of the create, and then only of the server', async () => {
        const id = await create({ form, fields: { body: 'first' } })
        await change(id, { fields: { body: 'stale', size: 3 } })
        expect((await widgetOf(id))?.fields).toMatchObject({ body: 'first', size: 3 })
        await change(id, { fields: null })
        expect((await widgetOf(id))?.fields).toMatchObject({ body: 'first' })
        await serverChange(id, { fields: { body: 'flushed' } })
        expect((await widgetOf(id))?.fields).toMatchObject({ body: 'flushed' })
    })

    test('a client cannot add it', async () => {
        const id = await create({ form, fields: { size: 1 } })
        await change(id, { fields: { body: 'late', size: 2 } })
        const stored = (await widgetOf(id))?.fields
        expect(stored).toMatchObject({ size: 2 })
        expect(stored).not.toHaveProperty('body')
    })

    test('a client write on a record with a form that cannot be read is refused', async () => {
        const broken = await createForm()
        const id = await create({ form: broken, fields: { body: 'first' } })
        await call('core.probeBreak', { id: broken })
        const sets: Row[] = [{ fields: { body: 'over' } }, { name: 'x' }, { form }]
        for (const set of sets) {
            await expect(change(id, set)).rejects.toMatchObject(refused('unreadable_form', 'form'))
        }
        expect((await widgetOf(id))?.fields).toMatchObject({ body: 'first' })
        // The code of the package can move the record to a form that can be read
        await serverChange(id, { form })
        await change(id, { name: 'x' })
    })
})

describe('a computed value over the rows of the host', () => {
    test('a client cannot set it, and the server can', async () => {
        const id = await create({ form, total: 5, fields: { twice: 9 } })
        const made = await widgetOf(id)
        expect(made?.total).toBe(0)
        expect(made?.fields).not.toHaveProperty('twice')
        await serverChange(id, { total: 800, fields: { twice: 1600 } })
        await change(id, { name: 'renamed', total: 1, fields: { twice: 3 } })
        expect(await widgetOf(id)).toMatchObject({
            name: 'renamed',
            total: 800,
            fields: { twice: 1600 },
        })
    })
})

describe('what a package reads', () => {
    test('the definition of a form, and the files of a record', async () => {
        const id = await create({ form })
        const uploaded = await member.fetch('/api/files', {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'note.txt' },
            body: 'hello',
        })
        const { id: fileId } = (await uploaded.json()) as { id: string }
        const row = newId()
        await insert(member, 'core/formsstub_files', {
            id: row,
            widget: id,
            field: 'doc',
            file: fileId,
            size: 5,
            name: 'note.txt',
        })
        // A row with no file has nothing to read
        await insert(member, 'core/formsstub_files', { id: newId(), widget: id, field: 'doc' })
        expect(await call('core.probeRead', { form, record: id })).toEqual({
            form: { id: form, host: HOST, name: 'Order', definition },
            files: [{ field: 'doc', name: 'note.txt', size: 5, fileId, row }],
        })
        expect(await call('core.probeRead', { form: newId(), record: newId() })).toEqual({
            form: null,
            files: [],
        })
    })
})
