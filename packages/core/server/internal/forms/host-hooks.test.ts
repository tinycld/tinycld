import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { largeDefinition } from '@tinycld/core/server/internal/forms/fixtures/large-definitions'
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
import {
    addPage,
    allowSql,
    makeScratchApp,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import {
    linesOf,
    inTime as runInTime,
    startWithLog,
} from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { DEFINITION_MAX_BYTES } from '@tinycld/core/shared/internal/lib/forms/definition-size'
import {
    RECORD_FIELDS_MAX_BYTES,
    RECORD_FIELDS_MAX_VALUES,
} from '@tinycld/core/shared/internal/lib/forms/record-size'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// The server code of core in the copy of the app is the package `formsstub` here, with the imports that a package has: its collections are in the schema of core, and it binds the hooks to them.
const SCHEMA = `
import { and, collection, file, int, json, or, relation, text } from '@ferrobase/client/schema'

const signedIn = { read: () => and(), create: () => and(), update: () => and() }

export const formsstub = {
    formsstub_widgets: collection({
        fields: {
            name: text(),
            total: int({ required: true, default: 0 }),
            form: relation('forms', { onDelete: 'restrict' }),
            fields: json<Record<string, unknown>>(),
        },
        // The guard of a computed column over rows: \`formHostHooks\` does not have one
        fieldRules: { total: { write: () => or() } },
        rules: signedIn,
    }),
    formsstub_lines: collection({
        fields: {
            widget: relation('formsstub_widgets', { required: true, onDelete: 'cascade' }),
            amount: int(),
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
import { bindFormHost, hostRecordFiles, publicFormDefinition } from '@tinycld/core/server/forms'

// The total of the rows, in the write of the user who writes a row. It writes the widget, so it comes before the binding
// of the host: the beforeCommit hooks run in the order of their registration
hooks.beforeCommit('core/formsstub_lines', async ({ changes, db }) => {
    for (const { record } of changes) {
        const lines = await db.find('core/formsstub_lines', { where: { widget: { _eq: record.widget } } })
        const total = lines.reduce((sum, line) => sum + line.amount, 0)
        await db.update('core/formsstub_widgets', record.widget, { total })
    }
})

const host = bindFormHost({ hooks, reject, log }, {
    // The collections of this test are of core, and a key has the prefix of the package of its collection
    key: 'core:formsstub_widget',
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

// A custom computed key has no field rule. A \`before\` hook that comes after \`bindFormHost\` can fill it
const double = ({ record }) => {
    if (record.name.startsWith('double')) record.fields = { ...record.fields, twice: record.total * 2 }
}
hooks.before('core/formsstub_widgets', 'create', double)
hooks.before('core/formsstub_widgets', 'update', double)

rpc.define('core.probeWrite', async ({ id, set, asUser }, ctx) => {
    await (asUser ? ctx.db : ctx.admin.db).update('core/formsstub_widgets', id, set)
})
// \`memo\` is for a text that is too long for the payload of a job
jobs.define('probe-update', async ({ payload, db }) => {
    const { id, memo, set = { fields: { memo: 'a'.repeat(memo), note: 'x' } } } = payload
    await db.update('core/formsstub_widgets', id, set)
})
rpc.define('core.probeUpdate', async (payload) => {
    await jobs.enqueue('probe-update', payload)
})
// What no write can store: a definition from before an update of the package, or one that cannot be read
rpc.define('core.probeStore', async ({ id, definition }, ctx) => {
    await ctx.admin.db.sql\`UPDATE core_forms SET definition = \${definition} WHERE id = \${id}\`
})
// As a record from before a limit, which no write can make now
rpc.define('core.probeFields', async ({ id, fields }, ctx) => {
    await ctx.admin.db.sql\`UPDATE core_formsstub_widgets SET fields = \${fields} WHERE id = \${id}\`
})
rpc.define('core.probeRow', async ({ id }, ctx) => {
    const [row] = await ctx.admin.db.sql\`SELECT form, fields FROM core_formsstub_widgets WHERE id = \${id}\`
    return row
})
// Users that cannot sign in. A call to make each one costs the hash of a password
rpc.define('core.probeUsers', async ({ ids, metadata }, ctx) => {
    for (const id of ids) {
        await ctx.admin.db.sql\`INSERT INTO users (id, role, name, disabled, deleted, metadata)
            VALUES (\${id}, 'member', 'Person', 0, 0, \${metadata})\`
    }
})
rpc.define('core.probeRead',async ({ form, record }, ctx) => ({
    form: await publicFormDefinition(ctx.admin.db, form),
    files: await hostRecordFiles(ctx.admin.db, host, record),
}))
`

const HOST = 'core:formsstub_widget'
const WIDGETS = 'core/formsstub_widgets'

const logs = mkdtempSync(join(tmpdir(), 'host-hooks-log-'))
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
    // The check of a long text is there already, and no form can have such a field until Task 15 of the forms lane: the
    // copy of the app allows it
    edit('shared/internal/lib/forms/definition-schema.ts', text =>
        text.replace("['richtext', 'markdown']", '[]')
    )
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    edit('server/index.ts', text => `${text}import './probe'\n`)
    allowSql(app)
    // Without it, a test server writes only the warnings
    vi.stubEnv('RUST_LOG', 'debug')
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    vi.unstubAllEnvs()
    clients = testClients(server)
    owner = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
    rmSync(logs, { recursive: true, force: true })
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
    await settleJobs(server)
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

const store = (id: string, value: unknown) =>
    call('core.probeStore', { id, definition: JSON.stringify(value) })

const refused = (reason: string, fieldName: string) => ({ reason, field: fieldName })
const notInForm = (key: string) => refused('field_not_in_form', `fields.${key}`)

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

    // The builder gives its own text for this code. A relation of a package must have `onDelete: 'restrict'`
    test('the delete of a form that a record uses is refused', async () => {
        await create({ form })
        const second = await createForm()
        await create({ form: second })
        await expect(remove(owner, 'core/forms', second)).rejects.toMatchObject(taken)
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

    // More than the bound of a row, so that a read of the whole rows cannot pass on a fast machine
    test('takes 100 new persons at one time, also when their accounts are large', async () => {
        const keys = Array.from({ length: 10_000 }, (_, i) => [`key${i}`, i])
        const ids = Array.from({ length: 100 }, () => newId())
        await call('core.probeUsers', {
            ids,
            metadata: JSON.stringify(Object.fromEntries(keys)),
        })
        const fields = [...builtins, field('helpers', 'user', { label: 'Helpers', multiple: true })]
        const team = await createForm({ definition: { ...definition, fields } })
        const id = await create({ form: team, fields: { helpers: ids } })
        expect((await widgetOf(id))?.fields).toEqual({ helpers: ids })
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
        await store(broken, 'broken')
        const sets: Row[] = [{ fields: { body: 'over' } }, { name: 'x' }, { form }]
        for (const set of sets) {
            await expect(change(id, set)).rejects.toMatchObject(refused('unreadable_form', 'form'))
        }
        expect((await widgetOf(id))?.fields).toMatchObject({ body: 'first' })
        // The code of the package can move the record to a form that can be read
        await serverChange(id, { form })
        await change(id, { name: 'x' })
        // A client writes only keys of the form of the record, so no other form is read
        await expect(change(id, { fields: { ghost: 1 } })).rejects.toMatchObject(notInForm('ghost'))
        await change(id, { fields: { size: 4 } })
        await store(broken, definition)
        await expect(change(id, { fields: { ghost: 1 } })).rejects.toMatchObject(notInForm('ghost'))
    })
})

describe('a value of the server and another form', () => {
    const plain = { ...definition, fields: [...builtins, field('size', 'number')] }

    test('a client cannot set it with a change of the form, or without', async () => {
        const other = await createForm({ definition: plain })
        const id = await create({ form, fields: { body: 'room' } })
        await serverChange(id, { fields: { body: 'room', twice: 1600 } })
        await change(id, { form: other, fields: { body: 'stale', twice: 999, size: 1 } })
        const kept = { body: 'room', twice: 1600, size: 1 }
        expect((await widgetOf(id))?.fields).toEqual(kept)
        // Now the record has a form without them, so this is no old copy of a text of a room
        await expect(
            change(id, { fields: { body: 'stale', twice: 999, size: 1 } })
        ).rejects.toMatchObject(notInForm('body'))
        expect((await widgetOf(id))?.fields).toEqual(kept)
        // The form does not have these keys, so the write can leave them out
        await change(id, { fields: null })
        expect((await widgetOf(id))?.fields).toEqual({ body: 'room', twice: 1600 })
        await expect(
            create({ form: other, fields: { body: 'late', twice: 9 } })
        ).rejects.toMatchObject(notInForm('body'))
    })
})

describe('a form from before an update of the package', () => {
    // `price` is a built-in that the package removed; `name` and `total` are built-ins that it added
    const stale = {
        ...definition,
        fields: [
            field('price', 'builtin'),
            field('lines', 'builtin'),
            field('cost', 'number'),
            field('margin', 'computed', {
                decimals: 0,
                expression: { sub: [{ var: 'price' }, { var: 'cost' }] },
            }),
            field('why', 'text'),
        ],
        rules: [
            {
                key: 'reads_price',
                match: 'all',
                when: [{ field: 'price', op: 'is_empty' }],
                actions: [{ action: 'require', field: 'why' }],
            },
        ],
    }
    const staleForm = async () => {
        const id = await createForm()
        await store(id, stale)
        return id
    }

    test('follows the built-ins of the host at each write', async () => {
        const old = await staleForm()
        await expect(create({ form: old, name: '' })).rejects.toMatchObject(
            refused('invalid_record', 'name')
        )
        const made = await create({ form: old, fields: { cost: 3 } })
        await serverChange(made, { total: 500 })
        await change(made, { name: 'renamed' })
        expect((await widgetOf(made))?.total).toBe(500)

        // The record has its `margin` from before the update
        const amounts = [...builtins, field('cost', 'number'), field('margin', 'number')]
        const updated = await createForm({ definition: { ...definition, fields: amounts } })
        const id = await create({ form: updated, fields: { cost: 3, margin: 7 } })
        await serverChange(id, { total: 800 })
        await store(updated, stale)
        await change(id, { name: 'renamed' })
        expect(await widgetOf(id)).toMatchObject({
            name: 'renamed',
            total: 800,
            fields: { cost: 3, margin: 7 },
        })
    })

    test('is what a package reads', async () => {
        const old = await staleForm()
        const answer = (await call('core.probeRead', { form: old, record: newId() })) as {
            form: { definition: { fields: { key: string }[]; rules: unknown[] } }
        }
        const { fields, rules } = answer.form.definition
        expect(fields.map(f => f.key)).toEqual(['lines', 'cost', 'why', 'name', 'total'])
        expect(rules).toEqual([])
    })

    test('and so does a form that only another record uses', async () => {
        await staleForm()
        const id = await create({ form })
        // `margin` went with `price`, so no form has it
        await expect(change(id, { fields: { margin: 1 } })).rejects.toMatchObject(
            notInForm('margin')
        )
    })

    test('can be renamed when the built-ins of the host would take it above the limit', async () => {
        // At the limit, with none of the built-ins of the host
        const full = largeDefinition('fields', DEFINITION_MAX_BYTES - 50)
        const id = await createForm()
        await store(id, full)
        await update(owner, 'core/forms', id, { name: 'Renamed' })
        const stored = (await rows(owner, 'core/forms')).find(row => row.id === id)
        expect(stored).toMatchObject({ name: 'Renamed', definition: full })
    })
})

describe('a computed value over the rows of the host', () => {
    test('of a custom field: a client cannot set it, and a job can', async () => {
        const id = await create({ form, fields: { twice: 9 } })
        expect((await widgetOf(id))?.fields).not.toHaveProperty('twice')
        await serverChange(id, { fields: { twice: 1600 } })
        await change(id, { name: 'renamed', fields: { twice: 3 } })
        expect(await widgetOf(id)).toMatchObject({ name: 'renamed', fields: { twice: 1600 } })
    })

    test('of a custom field: a function of a user sets it only with full authority', async () => {
        const id = await create({ form })
        await call('core.probeWrite', { id, set: { fields: { twice: 1600 } }, asUser: false })
        expect((await widgetOf(id))?.fields).toEqual({ twice: 1600 })
        await call('core.probeWrite', { id, set: { fields: { twice: 3 } }, asUser: true })
        expect((await widgetOf(id))?.fields).toEqual({ twice: 1600 })
    })

    test('of a custom field: a later before hook writes it in the write of a user', async () => {
        const id = await create({ form, name: 'double', fields: { twice: 9 } })
        expect((await widgetOf(id))?.fields).toMatchObject({ twice: 0 })
        // The write of the total by the hook on the rows runs the hooks of the widget again
        await insert(member, 'core/formsstub_lines', { id: newId(), widget: id, amount: 4 })
        expect(await widgetOf(id)).toMatchObject({ total: 4, fields: { twice: 8 } })
        await change(id, { name: 'double again', fields: { twice: 3 } })
        expect((await widgetOf(id))?.fields).toMatchObject({ twice: 8 })
    })

    test('of a column: the field rule refuses a client', async () => {
        await expect(create({ form, total: 5 })).rejects.toMatchObject(denied)
        const id = await create({ form })
        await serverChange(id, { total: 800 })
        await expect(change(id, { total: 1 })).rejects.toMatchObject(denied)
        await change(id, { name: 'renamed' })
        expect((await widgetOf(id))?.total).toBe(800)
    })

    test('of a column: a beforeCommit hook on the rows writes it in the write of a user', async () => {
        const id = await create({ form })
        await insert(member, 'core/formsstub_lines', { id: newId(), widget: id, amount: 800 })
        expect((await widgetOf(id))?.total).toBe(800)
        await change(id, { name: 'renamed' })
        expect(await widgetOf(id)).toMatchObject({ name: 'renamed', total: 800 })
    })
})

describe('a key of another form', () => {
    test('is for server code only, which finds it also after many forms', async () => {
        const id = await create({ form: await createForm() })
        for (let i = 0; i < 12; i++) await createForm()
        await createForm({
            position: 2,
            definition: { ...definition, fields: [...builtins, field('far', 'number')] },
        })
        await expect(change(id, { fields: { far: 3 } })).rejects.toMatchObject(notInForm('far'))
        await serverChange(id, { fields: { far: 3 } })
        expect((await widgetOf(id))?.fields).toEqual({ far: 3 })
    })

    describe('in the record of a person', () => {
        const plain = { ...definition, fields: [...builtins, field('size', 'number')] }
        // No form has these keys. The text of the column must stay as it is
        const lost: Row = {
            note: 'x é 😀 "q" \\',
            nest: { b: 1.5, a: [1, 'z', null] },
            nil: null,
            zero: 0,
            no: false,
            big: 1e21,
        }
        const all = (value: Row[string]) =>
            Object.fromEntries(Object.keys(lost).map(k => [k, value]))
        const [noteLost, sizeLost] = ['note', 'size'].map(notInForm)
        const noObject = refused('invalid_record', 'fields')
        const forms: Record<string, string> = {}

        beforeAll(async () => {
            const sizeless = { ...definition, fields: [...builtins, field('cost', 'number')] }
            forms.same = await createForm({ definition: plain })
            forms['another with the same fields'] = await createForm({ definition: plain })
            forms['one without the field'] = await createForm({ definition: sizeless })
        })

        const rowOf = async (id: string) => {
            const row = (await call('core.probeRow', { id })) as { form: string; fields: string }
            return { form: row.form, fields: String(row.fields) }
        }
        const places = ['same', 'another with the same fields', 'one without the field']

        // What the write sends, what `size` is after it, or the refusal
        const writes: [string, Row[string], unknown, unknown][] = [
            ['other values', { ...all('changed'), size: 5 }, noteLost, noteLost],
            ['nulls', { ...all(null), size: 5 }, noteLost, noteLost],
            ['empty objects', { ...all({}), size: 5 }, noteLost, noteLost],
            ['empty lists', { ...all([]), size: 5 }, noteLost, noteLost],
            ['the stored values', { size: 5, ...lost }, 5, sizeLost],
            ['no such key', { size: 5 }, 5, sizeLost],
            ['an empty column', {}, undefined, 1],
            ['a null column', null, undefined, 1],
            ['a list', [], noObject, noObject],
            ['a text', 'x', noObject, noObject],
        ]
        const cases = writes.flatMap(([name, sent, inForm, notInForm]) =>
            places.map(
                place => [name, place, sent, place === places[2] ? notInForm : inForm] as const
            )
        )

        test.each(cases)('a write of %s, to the form %s', async (_, place, sent, expected) => {
            const id = await create({ form: forms.same, fields: { size: 1 } })
            const stored = JSON.stringify({ size: 1, ...lost })
            await call('core.probeFields', { id, fields: stored })
            const write = change(id, { fields: sent, form: forms[place] })
            if (typeof expected === 'object') {
                await expect(write).rejects.toMatchObject(expected as Row)
                expect(await rowOf(id)).toEqual({ form: forms.same, fields: stored })
                return
            }
            await write
            const after = await rowOf(id)
            expect(after.form).toBe(forms[place])
            const { size, ...others } = JSON.parse(after.fields)
            expect(size).toBe(expected)
            for (const key of Object.keys(lost))
                expect(JSON.stringify(others[key])).toBe(JSON.stringify(lost[key]))
        })

        test('an admin removes a field while a person edits it', async () => {
            const edited = await createForm({ definition: plain })
            const id = await create({ form: edited, fields: { size: 1 } })
            await update(owner, 'core/forms', edited, {
                definition: { ...definition, fields: builtins },
            })
            await expect(change(id, { fields: { size: 42 } })).rejects.toMatchObject({
                ...notInForm('size'),
                message: expect.stringContaining('"size" is not a field of the form'),
            })
        })

        test('another person moves the record to another form', async () => {
            const id = await create({ form: forms.same, fields: { size: 1 } })
            await change(id, { form: forms[places[2]] })
            await expect(change(id, { fields: { size: 42 } })).rejects.toMatchObject(
                notInForm('size')
            )
            expect((await widgetOf(id))?.fields).toEqual({ size: 1 })
        })

        test('the log has the keys that a write left out, and no value', async () => {
            const id = await create({ form: forms.same, fields: { size: 1 } })
            const stored = JSON.stringify({ size: 1, left_out_key: 'left out value' })
            await call('core.probeFields', { id, fields: stored })
            await change(id, { fields: { size: 2 } })
            const [line, ...others] = linesOf(logs, 'kept the values of fields', 'left_out_key')
            expect(others).toEqual([])
            expect(line).toContain('DEBUG')
            expect(line).toContain(id)
            expect(line).not.toContain('left out value')
        })
    })
})

describe('the size of the custom fields', () => {
    const long = (bytes: number) => ({ memo: 'a'.repeat(bytes), note: 'x' })
    const roomy = {
        ...definition,
        fields: [...builtins, field('memo', 'markdown'), field('note', 'text')],
    }
    // A hook that runs out of time shows at once, and not as a test that is silent for 30 s
    const inTime = <T>(run: () => Promise<T>) => runInTime(server, run)

    test.each([
        'a field',
        'the cells of a table',
    ])('at both limits, with 100 new persons in %s and the largest form, a write passes', async place => {
        const inCells = place === 'the cells of a table'
        const column = (key: string, kind: string) => ({
            key,
            label: key,
            kind,
            required: true,
            hidden: false,
            width: 'auto',
        })
        const columns = ['a', 'b', 'c', 'd'].map(key => column(key, 'text'))
        if (inCells) columns.push(column('who', 'user'))
        const table = field('items', 'table', { columns })
        const people = inCells ? [] : [field('helpers', 'user', { multiple: true })]
        const some = [...builtins, table, ...people]
        const { rules } = largeDefinition('rules', DEFINITION_MAX_BYTES - 4_000)
        const toggles = [field('a', 'toggle'), field('b', 'toggle')]
        const largest = { ...definition, fields: [...some, ...toggles], rules }
        const [first, second] = [
            await inTime(() => createForm({ definition: largest })),
            await inTime(() => createForm({ definition: largest })),
        ]
        const helpers = Array.from({ length: 100 }, () => newId())
        await call('core.probeUsers', { ids: helpers, metadata: null })
        // The column, the two lists and the persons are 103 values, and a row has 6
        // A person cell is one more value of a row, so there are fewer rows, with more text to reach the size limit
        const count = Math.floor((RECORD_FIELDS_MAX_VALUES - 103) / (inCells ? 7 : 6))
        const full = (letter: string) => {
            const items = Array.from({ length: count }, (_, i) => {
                const text = letter.repeat(inCells ? 58 : 55)
                const row: Record<string, string> = {
                    id: `${i}`,
                    a: text,
                    b: text,
                    c: text,
                    d: text,
                }
                if (inCells) row.who = helpers[i % helpers.length]
                return row
            })
            const values: Record<string, Record<string, string>[] | string[]> = { items }
            if (!inCells) values.helpers = helpers
            return values
        }
        expect(count).toBeGreaterThanOrEqual(helpers.length)
        const bytes = JSON.stringify(full('a')).length
        expect(bytes).toBeLessThanOrEqual(RECORD_FIELDS_MAX_BYTES)
        expect(bytes).toBeGreaterThan(0.95 * RECORD_FIELDS_MAX_BYTES)

        const id = await inTime(() => create({ form: first, fields: full('a') }))
        await inTime(() => change(id, { fields: full('b') }))
        await inTime(() => change(id, { form: second, fields: full('c') }))
        expect(await widgetOf(id)).toMatchObject({ form: second, fields: full('c') })
    })

    test('is refused at a write, and a stored value that stays is not', async () => {
        const wide = await createForm({ definition: roomy })
        const tooLarge = refused('invalid_record', 'fields.memo')
        const refuse = (write: () => Promise<unknown>) =>
            inTime(() => expect(write()).rejects.toMatchObject(tooLarge))
        await refuse(() => create({ form: wide, fields: long(280_000) }))
        const id = await inTime(() => create({ form: wide, fields: long(200_000) }))
        await refuse(() => change(id, { fields: long(280_000) }))
        await call('core.probeFields', { id, fields: JSON.stringify(long(300_000)) })
        await inTime(() => change(id, { name: 'renamed' }))
        expect((await widgetOf(id))?.fields).toEqual(long(300_000))
        // Smaller, but still above the limit
        await inTime(() => change(id, { fields: long(290_000) }))
        await refuse(() => change(id, { fields: long(290_001) }))
        await call('core.probeUpdate', { id, memo: 280_000 })
        await settleJobs(server)
        expect((await widgetOf(id))?.fields).toEqual(long(280_000))
    })

    test('counts the values of an earlier form, also when the write leaves them out', async () => {
        const wide = await createForm({ definition: roomy })
        const extra = { ...definition, fields: [...builtins, field('extra', 'markdown')] }
        const other = await createForm({ definition: extra })
        const id = await create({ form: wide, fields: { memo: 'a'.repeat(200_000) } })
        await change(id, { form: other })
        const copies: Row[] = [{}, { memo: 'a'.repeat(200_000) }]
        for (const sent of copies) {
            const write = change(id, { fields: { ...sent, extra: 'b'.repeat(80_000) } })
            await expect(write).rejects.toMatchObject({
                ...refused('invalid_record', 'form'),
                message: expect.stringContaining('"memo", a field that an earlier form'),
            })
        }
        await change(id, { fields: { extra: 'b'.repeat(40_000) } })
        const { memo, extra: stored } = (await widgetOf(id))?.fields as Record<string, string>
        expect([memo.length, stored.length]).toEqual([200_000, 40_000])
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
