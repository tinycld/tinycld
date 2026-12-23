import { connect, newId, type Row } from '@ferrobase/client'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    startCoreServer,
    syncUrl,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

const HOST = 'core:web_form'

let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
let defaultId: string

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    admin = await clients.signIn('admin')
    const made = await admin.connection.call('core.ensureDefaultForm', { host: HOST })
    defaultId = (made as { form: string }).form
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const textField = (key: string, more: Row = {}) => ({
    key,
    kind: 'text',
    page: 'main',
    label: 'Text',
    width: 'full',
    required: false,
    hidden: false,
    ...more,
})

const definitionOf = (...fields: Row[]) => ({
    version: 1,
    pages: [{ key: 'main', title: 'Order' }],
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
    definition: definitionOf(textField('message')),
    is_default: false,
    archived: false,
    position: 1,
    ...set,
})

const create = (set: Row = {}) => insert(admin, 'core/forms', newForm(set))
const change = (id: string, set: Row) => update(admin, 'core/forms', id, set)
const forms = () => rows(admin, 'core/forms')
const formOf = async (id: string) => (await forms()).find(form => form.id === id)

const refused = (reason: string, field: string) => ({ code: 'rejected', reason, field })

/**
 * A client of an admin whose `answers` has each answer of the server to a write. The client sends a write that was too
 * slow (`hook_timeout`) again, for about 30 s, so only the socket shows the first answer.
 */
async function watchedClient() {
    const { token } = await server.signIn({ role: 'admin' })
    const answers: unknown[] = []
    const connection = connect({
        url: syncUrl(server),
        auth: () => token,
        webSocketFactory: url => {
            const socket = new WebSocket(url)
            socket.addEventListener('message', ({ data }) => {
                const message = JSON.parse(String(data))
                if (message.t === 'writeResult') answers.push(message)
            })
            return socket
        },
    })
    onTestFinished(() => connection.close())
    return { client: { id: '', connection }, answers }
}

describe('the checks of a form', () => {
    test('refuses a host that no package provides', async () => {
        await expect(create({ host: 'x:y' })).rejects.toMatchObject(refused('unknown_host', 'host'))
    })

    test('refuses a definition that is not one, and names its first problem', async () => {
        await expect(create({ definition: { version: 1 } })).rejects.toMatchObject({
            ...refused('invalid_definition', 'definition.pages'),
            message: expect.stringContaining('is missing'),
        })
        const two = definitionOf(textField('message'), textField('message'))
        await expect(create({ definition: two })).rejects.toMatchObject(
            refused('invalid_definition', 'definition.fields.1.key')
        )
    })

    test('refuses a wrong definition of an update, and stores nothing', async () => {
        const { id, definition } = await create()
        await expect(change(id, { definition: { version: 1 } })).rejects.toMatchObject({
            reason: 'invalid_definition',
        })
        expect(await formOf(id)).toMatchObject({ definition })
    })

    test('stores the parsed definition', async () => {
        const sent = {
            version: 1,
            pages: [{ key: 'main', title: '  Order  ' }],
            fields: [textField('message')],
            extra: 'no part of a definition',
        }
        const { id } = await create({ definition: sent })
        const stored = (await formOf(id))?.definition
        expect(stored).toEqual(definitionOf(textField('message')))
    })

    test('refuses a definition of more than 1,000,000 bytes', async () => {
        // Two bytes each, so the bytes are over the limit and the characters are not
        const definition = { ...definitionOf(), note: 'é'.repeat(500_000) }
        await expect(create({ definition })).rejects.toMatchObject(
            refused('definition_too_large', 'definition')
        )
    })

    // The check of so many wrong values can take more than the time of a hook. The client sends such a write again for
    // about 30 s, so the test reads the first answer of the server from the socket, and ends the connection
    test('refuses 400,000 wrong fields, not with a server error', async () => {
        const before = await forms()
        const { client, answers } = await watchedClient()
        const row = newForm({ definition: { fields: new Array(400_000).fill(0) } })
        // The write ends with `closed` when the test ends the connection
        const write = insert(client, 'core/forms', row).catch(error => error)

        await vi.waitUntil(() => answers.length > 0, { timeout: 20_000 })
        expect(answers[0]).toMatchObject({
            ok: false,
            error: { code: expect.stringMatching(/^(rejected|hook_timeout)$/) },
        })
        client.connection.close()
        await write
        expect(await forms()).toEqual(before)
    })

    test.each([
        ['name', '', 'invalid_name'],
        ['name', 'n'.repeat(121), 'invalid_name'],
        ['host', `x:${'y'.repeat(119)}`, 'invalid_host'],
        ['slug', 's'.repeat(61), 'invalid_slug'],
        ['slug', '1st', 'invalid_slug'],
        ['slug', 'No Space', 'invalid_slug'],
    ])('refuses the %s `%s`', async (field, value, reason) => {
        await expect(create({ [field]: value })).rejects.toMatchObject(refused(reason, field))
    })

    test('takes a name of 120 characters and a slug of 60', async () => {
        const name = '😀'.repeat(120)
        const slug = 's'.repeat(60)
        const { id } = await create({ name, slug })
        expect(await formOf(id)).toMatchObject({ name, slug })
    })

    test('checks the limits at an update', async () => {
        const { id } = await create()
        await expect(change(id, { name: 'n'.repeat(121) })).rejects.toMatchObject(
            refused('invalid_name', 'name')
        )
        await expect(change(id, { slug: 'A' })).rejects.toMatchObject(
            refused('invalid_slug', 'slug')
        )
    })

    test('takes an empty slug only for a new form', async () => {
        const { id, slug } = await create()
        await expect(change(id, { slug: '' })).rejects.toMatchObject(
            refused('invalid_slug', 'slug')
        )
        expect(await formOf(id)).toMatchObject({ slug })
    })

    test('does not move a form to another host', async () => {
        const { id } = await create()
        await expect(change(id, { host: 'core:other' })).rejects.toMatchObject(
            refused('host_immutable', 'host')
        )
    })
})

describe('the slug of a form', () => {
    test('gets a number when another form of the host has it, also at the same time', async () => {
        const made = await Promise.all([1, 2, 3].map(() => create({ slug: 'job' })))
        const ids = made.map(form => form.id)
        const slugs = (await forms()).filter(f => ids.includes(String(f.id))).map(f => f.slug)
        expect(slugs.sort()).toEqual(['job', 'job_2', 'job_3'])
    })

    test('stays 60 characters long with a number', async () => {
        const slug = 'l'.repeat(60)
        await create({ slug })
        const { id } = await create({ slug })
        expect(await formOf(id)).toMatchObject({ slug: `${'l'.repeat(58)}_2` })
    })

    test('comes from the name when the client gives none', async () => {
        const { id } = await create({ slug: '', name: 'Demandé à 2!' })
        expect(await formOf(id)).toMatchObject({ slug: 'demande_a_2' })
    })

    test('cannot change to the slug of another form of the host', async () => {
        const taken = await create()
        const { id, slug } = await create()
        await expect(change(id, { slug: taken.slug })).rejects.toMatchObject({
            ...refused('slug_taken', 'slug'),
            message: 'Another form has this slug. Give another one.',
        })
        expect(await formOf(id)).toMatchObject({ slug })
        // A free one, and the one that it has
        const free = `free_${newId().toLowerCase()}`
        await change(id, { slug: free })
        await change(id, { slug: free, name: 'Renamed' })
        expect(await formOf(id)).toMatchObject({ slug: free, name: 'Renamed' })
    })

    test('stays at an update of its form', async () => {
        const { id, slug } = await create()
        await change(id, { name: 'Renamed' })
        expect(await formOf(id)).toMatchObject({ name: 'Renamed', slug })
    })
})

describe('the default form of a host', () => {
    test('is not archived', async () => {
        await expect(change(defaultId, { archived: true })).rejects.toMatchObject(
            refused('default_unarchivable', 'archived')
        )
        await expect(create({ is_default: true, archived: true })).rejects.toMatchObject(
            refused('default_unarchivable', 'archived')
        )
        // Another form is archived as usual
        const { id } = await create()
        await change(id, { archived: true })
        expect(await formOf(id)).toMatchObject({ archived: true })
    })

    test('stays the default until another form takes its place', async () => {
        await expect(change(defaultId, { is_default: false })).rejects.toMatchObject(
            refused('default_required', 'is_default')
        )
        expect(await formOf(defaultId)).toMatchObject({ is_default: true })
    })

    test('is not deleted', async () => {
        await expect(remove(admin, 'core/forms', defaultId)).rejects.toMatchObject(
            refused('default_undeletable', 'id')
        )
        const { id } = await create()
        await remove(admin, 'core/forms', id)
        expect(await formOf(id)).toBeUndefined()
    })

    test('can be deleted in the write that makes another form the default', async () => {
        const old = await create({ is_default: true })
        const next = newForm({ is_default: true })
        await admin.connection.write(
            [
                { op: 'insert', collection: 'core/forms', row: next },
                { op: 'delete', collection: 'core/forms', id: old.id },
            ],
            { jsonFields: new Set(['definition']) }
        )
        expect((await forms()).filter(f => f.is_default).map(f => f.id)).toEqual([next.id])
        expect(await formOf(old.id)).toBeUndefined()
        defaultId = next.id
    })

    test('changes in one write: a new default takes the place of the old one', async () => {
        const { id } = await create()
        const defaults = async () => (await forms()).filter(f => f.is_default).map(f => f.id)
        await change(id, { is_default: true })
        expect(await defaults()).toEqual([id])
        const made = await create({ is_default: true })
        expect(await defaults()).toEqual([made.id])
        await change(defaultId, { is_default: true })
        expect(await defaults()).toEqual([defaultId])
    })
})

// Not a limit of this test: the server refuses the write itself when the hooks of one record take more than 100 ms
test('saves a large form in the time of a hook', async () => {
    const columns = Array.from({ length: 20 }, (_, i) => ({
        key: `c${i}`,
        kind: 'number',
        label: 'Column',
    }))
    const fields = Array.from({ length: 200 }, (_, i) =>
        textField(`f${i}`, i < 10 ? { kind: 'table', columns } : {})
    )
    const definition = definitionOf(...fields)
    const { client, answers } = await watchedClient()
    const { id } = await insert(client, 'core/forms', newForm({ definition }))
    const times: number[] = []
    for (let save = 0; save < 20; save++) {
        const start = performance.now()
        await update(client, 'core/forms', id, {
            definition: { ...definition, pages: [{ key: 'main', title: `${save}` }] },
        })
        times.push(performance.now() - start)
    }
    // A write that was too slow has a refusal here, also when the client sent it again with success
    expect(answers).toEqual(Array(21).fill(expect.objectContaining({ ok: true })))
    times.sort((a, b) => a - b)
    const median = ((times[9] ?? 0) + (times[10] ?? 0)) / 2
    process.stdout.write(
        `save of a large form: median ${median.toFixed(1)} ms, largest ${times[19]?.toFixed(1)} ms\n`
    )
})
