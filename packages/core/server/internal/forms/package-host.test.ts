import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    allowSql,
    makeScratchApp,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { CUSTOM_KINDS } from '@tinycld/core/shared/lib/forms/definition'
import { afterAll, beforeAll, expect, test } from 'vitest'

// A host of a package, with built-in fields. The server code of core in the copy of the app provides the host, with no
// hooks of a package. The function writes what no hook lets a client write: the states that an update of a package
// leaves.
const PROBE = `
import { rpc } from 'ferrobase:server'
import { provideFormHost } from '@tinycld/core/server/internal/forms/hosts'

provideFormHost({
    key: 'formsstub:widget',
    label: 'Widget',
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'name', 'notes', 'form', 'fields'],
    builtin: [
        { key: 'name', label: 'Name', kind: 'text', storage: 'column', required: true },
        { key: 'notes', label: 'Notes', kind: 'textarea', storage: 'column' },
    ],
})

rpc.define('core.probeForm',async ({ id, host, isDefault, archived, definition }, ctx) => {
    const db = ctx.admin.db
    if (host !== undefined) await db.sql\`UPDATE core_forms SET host = \${host} WHERE id = \${id}\`
    if (isDefault !== undefined) await db.sql\`UPDATE core_forms SET is_default = \${isDefault} WHERE id = \${id}\`
    if (archived !== undefined) await db.sql\`UPDATE core_forms SET archived = \${archived} WHERE id = \${id}\`
    if (definition !== undefined) await db.sql\`UPDATE core_forms SET definition = \${definition} WHERE id = \${id}\`
})
`

const HOST = 'formsstub:widget'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let owner: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    allowSql(app)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    owner = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const builtin = (key: string, label: string, required: boolean) => ({
    key,
    kind: 'builtin',
    page: 'main',
    label,
    width: 'full',
    required,
    hidden: false,
})
const nameField = builtin('name', 'Name', true)
const notesField = builtin('notes', 'Notes', false)

const definitionOf = (...fields: Row[]) => ({
    version: 1,
    pages: [{ key: 'main', title: 'Widget' }],
    fields,
    rules: [],
    defaults: {},
    submit: { required: [] },
})

const newForm = (set: Row = {}) => ({
    id: newId(),
    host: HOST,
    name: 'Order',
    slug: `order_${newId().toLowerCase()}`,
    definition: definitionOf(nameField, notesField),
    is_default: false,
    archived: false,
    position: 1,
    ...set,
})

const create = (set: Row = {}) => insert(owner, 'core/forms', newForm(set))
const change = (id: string, set: Row) => update(owner, 'core/forms', id, set)
const formOf = async (id: string) => (await rows(owner, 'core/forms')).find(f => f.id === id)
const probe = (args: Row) => owner.connection.call('core.probeForm', args)
const ensure = () =>
    owner.connection.call('core.ensureDefaultForm', { host: HOST }) as Promise<{ form: string }>

test('the default form has each built-in of the host', async () => {
    const { form } = await ensure()
    expect(await formOf(form)).toMatchObject({
        name: 'Widget',
        slug: 'widget',
        definition: definitionOf(nameField, notesField),
    })
})

test('the list of hosts gives each custom kind for a host that names none', async () => {
    const answer = await owner.fetch('/api/core/forms/hosts')
    const { hosts } = await answer.json()
    expect(hosts.find((host: { key: string }) => host.key === HOST)).toEqual({
        key: HOST,
        label: 'Widget',
        kinds: [...CUSTOM_KINDS].sort(),
        builtins: [
            { key: 'name', label: 'Name', kind: 'text', required: true },
            { key: 'notes', label: 'Notes', kind: 'textarea', required: false },
        ],
    })
})

test('refuses a definition without a built-in of the host', async () => {
    await expect(create({ definition: definitionOf(nameField) })).rejects.toMatchObject({
        reason: 'invalid_definition',
        message: expect.stringContaining('notes'),
    })
})

test('a save stores the built-ins that the host has now', async () => {
    const { id } = await create()
    // As a form that a version of the package before `notes` made, and with `legacy`, which it has no more
    const older = definitionOf(nameField, builtin('legacy', 'Legacy', false))
    await probe({ id, definition: JSON.stringify(older) })
    expect((await formOf(id))?.definition).toEqual(older)
    await change(id, { name: 'Renamed' })
    expect(await formOf(id)).toMatchObject({
        name: 'Renamed',
        definition: definitionOf(nameField, notesField),
    })
})

test('a new default takes the place of a form with a definition that is not valid now', async () => {
    const { form: first } = await ensure()
    const hidden = { ...nameField, hidden: true }
    await probe({ id: first, definition: JSON.stringify(definitionOf(hidden, notesField)) })
    // The hook does not look at a definition that a write leaves as it is. A change of it must give a valid one
    await change(first, { name: 'x' })
    const retitled = { ...definitionOf(hidden, notesField), pages: [{ key: 'main', title: 'x' }] }
    await expect(change(first, { definition: retitled })).rejects.toMatchObject({
        reason: 'invalid_definition',
    })
    const next = await create({ is_default: true })
    expect(await formOf(first)).toMatchObject({ is_default: false })
    expect(await formOf(next.id)).toMatchObject({ is_default: true })
    await change(first, { archived: true })
    expect(await formOf(first)).toMatchObject({ name: 'x', archived: true })
    await change(first, { archived: false })
    // The tests below promote forms, and a promoted form must be valid
    await probe({ id: first, definition: JSON.stringify(definitionOf(nameField, notesField)) })
})

test('a host with no default form gets its first form that is not archived', async () => {
    const { form: current } = await ensure()
    // Positions below those of the forms of the other tests
    const later = await create({ position: -1 })
    const earlier = await create({ position: -2 })
    const archived = await create({ position: -3, archived: true })
    await probe({ id: current, isDefault: false, archived: true })
    expect(await ensure()).toEqual({ form: earlier.id })
    expect(await formOf(earlier.id)).toMatchObject({ is_default: true, archived: false })
    for (const { id } of [later, archived]) {
        expect(await formOf(id)).toMatchObject({ is_default: false })
    }
})

test('a host with only archived forms gets the first one back', async () => {
    const all = (await rows(owner, 'core/forms')).filter(f => f.host === HOST)
    for (const { id } of all) await probe({ id, isDefault: false, archived: true })
    const [first] = [...all].sort((a, b) => Number(a.position) - Number(b.position))
    const { form } = await ensure()
    expect((await formOf(form))?.position).toBe(first?.position)
    expect(await formOf(form)).toMatchObject({ is_default: true, archived: false })
})

test('a form of a host that is not installed can only be deleted', async () => {
    await ensure()
    const { id } = await create()
    await probe({ id, host: 'formsstub:gone' })
    const changes: Row[] = [{ name: 'x' }, { archived: true }]
    for (const set of changes) {
        await expect(change(id, set)).rejects.toMatchObject({
            reason: 'unknown_host',
            field: 'host',
        })
    }
    await remove(owner, 'core/forms', id)
    expect(await formOf(id)).toBeUndefined()
})

test('a seed cannot store a definition that is not valid', () => {
    const seed = `
import { defineSeed } from '@ferrobase/client/seed'
export default defineSeed(async ctx => {
    await ctx.put('core/forms', {
        id: ctx.id('bad'), host: 'core:web_form', name: 'Bad', slug: 'bad',
        definition: { version: 1 }, is_default: true, archived: false, position: 0,
    })
})
`
    writeFileSync(join(app.dir, 'packages/widgets/seed.ts'), seed)
    expect(() => app.seed('bad-form')).toThrow('invalid_definition')
})
