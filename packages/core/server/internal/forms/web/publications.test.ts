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
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// `livePublication` runs only in the server, so a function of the copy of the app calls it. A second host is for a form
// that is no web form. The raw writes make states that no hook lets a write make.
const PROBE = `
import { rpc } from 'ferrobase:server'
import { provideFormHost } from '@tinycld/core/server/internal/forms/hosts'
import { livePublication } from '@tinycld/core/server/internal/forms/web/publications'

provideFormHost({
    key: 'formsstub:widget',
    label: 'Widget',
    collection: 'formsstub/widgets',
    formColumn: 'form',
    fieldsColumn: 'fields',
    columns: ['id', 'form', 'fields'],
    builtin: [],
})

rpc.define('core.probeLive', async ({ token }, ctx) => livePublication(ctx.admin.db, token))

rpc.define('core.probeCreate', async ({ id, form, token, asUser }, ctx) => {
    const db = asUser ? ctx.db : ctx.admin.db
    await db.create('core/form_publications', { id, form, token })
})

rpc.define('core.probeSubmission',async ({ form, publication }, ctx) => {
    await ctx.admin.db.create('core/form_submissions', {
        form,
        publication,
        answers: {},
        client_id: 'probe',
        created: Date.now(),
    })
})

rpc.define('core.probeRaw', async ({ id, host, definition }, ctx) => {
    const db = ctx.admin.db
    if (host !== undefined) await db.sql\`UPDATE core_forms SET host = \${host} WHERE id = \${id}\`
    if (definition !== undefined) await db.sql\`UPDATE core_forms SET definition = \${definition} WHERE id = \${id}\`
})
`

const WEB_FORM = 'core:web_form'
const PUBLICATIONS = 'core/form_publications'

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    allowSql(app)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const definition = {
    version: 1,
    pages: [{ key: 'main', title: 'Order' }],
    fields: [],
    rules: [],
    defaults: {},
    submit: { required: [] },
}

async function createForm(host = WEB_FORM) {
    const id = newId()
    await insert(admin, 'core/forms', {
        id,
        host,
        name: 'Order',
        slug: `order_${id.toLowerCase()}`,
        definition,
        is_default: false,
        archived: false,
        position: 1,
    })
    return id
}

async function read(id: string) {
    const found = (await rows(admin, PUBLICATIONS)).find(row => row.id === id)
    if (found === undefined) throw new Error(`no publication ${id}`)
    return found as Row & { token: string; form: string }
}

/** Only the form, as a client that leaves each other value to the server. */
async function publish(set: Row = {}) {
    const id = newId()
    const form = typeof set.form === 'string' ? set.form : await createForm()
    await insert(admin, PUBLICATIONS, { id, ...set, form })
    return read(id)
}

async function change(id: string, set: Row) {
    await update(admin, PUBLICATIONS, id, set)
    return read(id)
}

const live = (token: string) => admin.connection.call('core.probeLive', { token })

const refused = (reason: string, field: string) => ({ code: 'rejected', reason, field })

const TOKEN = /^[A-Za-z0-9]{32}$/

describe('the token and the defaults', () => {
    test('are of the server', async () => {
        const made = await publish()
        expect(made).toMatchObject({
            enabled: false,
            allowed_domains: '',
            require_pow: false,
            retention_days: 90,
            max_upload_mb: 25,
            confirmation: 'Thank you. We received your submission.',
        })
        expect(made.token).toMatch(TOKEN)
    })

    test('a zero and an empty text take the default', async () => {
        const made = await publish({ retention_days: 0, max_upload_mb: 0, confirmation: '  ' })
        expect(made).toMatchObject({
            retention_days: 90,
            max_upload_mb: 25,
            confirmation: 'Thank you. We received your submission.',
        })
    })

    test('a client cannot choose a token', async () => {
        const chosen = 'a'.repeat(32)
        const made = await publish({ token: chosen })
        expect(made.token).toMatch(TOKEN)
        expect(made.token).not.toBe(chosen)
        await expect(change(made.id as string, { token: 'mine' })).rejects.toMatchObject(
            refused('token_server_owned', 'token')
        )
        expect(await read(made.id as string)).toMatchObject({ token: made.token })
    })

    // The hook has the caller of the function as its user for both writes, so only the authority tells them apart
    test('a function of a user chooses a token only with full authority', async () => {
        const chosen = 'b'.repeat(32)
        const make = async (asUser: boolean) => {
            const id = newId()
            const form = await createForm()
            await admin.connection.call('core.probeCreate', { id, form, token: chosen, asUser })
            return (await read(id)).token
        }
        expect(await make(false)).toBe(chosen)
        const made = await make(true)
        expect(made).toMatch(TOKEN)
        expect(made).not.toBe(chosen)
    })

    test('an empty token makes a new one, and another change keeps it', async () => {
        const made = await publish()
        const id = made.id as string
        expect(await change(id, { enabled: true })).toMatchObject({ token: made.token })
        const again = await change(id, { token: '' })
        expect(again.token).toMatch(TOKEN)
        expect(again.token).not.toBe(made.token)
    })
})

describe('the checks of a publication', () => {
    test('refuses a form of another host', async () => {
        const other = await createForm('formsstub:widget')
        await expect(publish({ form: other })).rejects.toMatchObject(
            refused('not_web_form', 'form')
        )
    })

    test('refuses a form that does not exist', async () => {
        await expect(publish({ form: newId() })).rejects.toMatchObject(
            refused('not_web_form', 'form')
        )
    })

    test('the form never changes', async () => {
        const made = await publish()
        const next = await createForm()
        await expect(change(made.id as string, { form: next })).rejects.toMatchObject(
            refused('form_immutable', 'form')
        )
        expect(await read(made.id as string)).toMatchObject({ form: made.form })
    })

    test('refuses a site that cannot frame a page', async () => {
        const made = await publish()
        await expect(
            change(made.id as string, { allowed_domains: 'example.com' })
        ).rejects.toMatchObject({
            ...refused('invalid_origin', 'allowed_domains'),
            message: expect.stringContaining('must include a scheme'),
        })
        await expect(publish({ allowed_domains: 'https://[::1]' })).rejects.toMatchObject(
            refused('invalid_origin', 'allowed_domains')
        )
    })

    // The public URL of a test server is `http://127.0.0.1:<port>`
    test('refuses a page of the same site, at a create and at a change of the list', async () => {
        const made = await publish()
        for (const site of ['http://127.0.0.1:4999', 'https://127.0.0.1']) {
            const refusal = {
                ...refused('invalid_origin', 'allowed_domains'),
                message: expect.stringContaining(`"${site}" is on the same site`),
            }
            await expect(publish({ allowed_domains: site })).rejects.toMatchObject(refusal)
            await expect(
                change(made.id as string, { allowed_domains: `https://a.example ${site}` })
            ).rejects.toMatchObject(refusal)
        }
        expect(await read(made.id as string)).toMatchObject({ allowed_domains: '' })
    })

    test('takes an http site when the server uses http', async () => {
        const made = await publish({ allowed_domains: 'http://a.example' })
        expect(made).toMatchObject({ allowed_domains: 'http://a.example' })
    })

    test('stores the sites as one list', async () => {
        const made = await publish()
        const sent = ' https://A.example/  https://b.example '
        expect(await change(made.id as string, { allowed_domains: sent })).toMatchObject({
            allowed_domains: 'https://a.example https://b.example',
        })
    })

    test.each([
        ['retention_days', -1],
        ['retention_days', 3651],
        ['max_upload_mb', -1],
        ['max_upload_mb', 101],
    ])('refuses %s of %i', async (field, value) => {
        const made = await publish()
        await expect(change(made.id as string, { [field]: value })).rejects.toMatchObject(
            refused('out_of_range', field)
        )
    })

    test('takes the ends of each range', async () => {
        const made = await publish({ retention_days: 1, max_upload_mb: 100 })
        expect(made).toMatchObject({ retention_days: 1, max_upload_mb: 100 })
        expect(
            await change(made.id as string, { retention_days: 3650, max_upload_mb: 1 })
        ).toMatchObject({ retention_days: 3650, max_upload_mb: 1 })
    })

    test('refuses a confirmation of more than 4000 characters', async () => {
        await expect(publish({ confirmation: 'a'.repeat(4001) })).rejects.toMatchObject(
            refused('invalid_confirmation', 'confirmation')
        )
    })

    test('deletes a publication with no submission, and keeps one with submissions', async () => {
        const empty = await publish()
        await remove(admin, PUBLICATIONS, empty.id as string)

        const used = await publish()
        await admin.connection.call('core.probeSubmission', {
            form: used.form,
            publication: used.id,
        })
        await expect(remove(admin, PUBLICATIONS, used.id as string)).rejects.toMatchObject({
            ...refused('publication_has_submissions', 'id'),
            message: expect.stringContaining('Turn it off'),
        })
        const ids = (await rows(admin, PUBLICATIONS)).map(row => row.id)
        expect(ids).toContain(used.id)
        expect(ids).not.toContain(empty.id)
    })
})

describe('a form with a stored definition that is not valid', () => {
    const toggle = {
        key: 'a',
        kind: 'toggle',
        page: 'main',
        label: 'A',
        width: 'full',
        required: false,
        hidden: false,
    }
    // Two fields with one key: no save takes it, and the checks can read it
    const invalid = JSON.stringify({ ...definition, fields: [toggle, toggle] })
    const spoil = (id: string) =>
        admin.connection.call('core.probeRaw', { id, definition: invalid })

    test('gets no first link', async () => {
        const form = await createForm()
        await spoil(form)
        await expect(publish({ form })).rejects.toMatchObject(refused('invalid_definition', 'form'))
    })

    test.each(['null', '"a"', '[]', '{"fields":[null]}'])('gets no first link: %s', async raw => {
        const form = await createForm()
        await admin.connection.call('core.probeRaw', { id: form, definition: raw })
        await expect(publish({ form })).rejects.toMatchObject(refused('invalid_definition', 'form'))
    })

    test('says which field has the error, and what to do', async () => {
        const form = await createForm()
        const story = { ...toggle, key: 'story', kind: 'textarea', label: 'Story' }
        const defaults = { story: 'x'.repeat(10_001) }
        await admin.connection.call('core.probeRaw', {
            id: form,
            definition: JSON.stringify({ ...definition, fields: [story], defaults }),
        })
        await expect(publish({ form })).rejects.toMatchObject({
            ...refused('invalid_definition', 'form'),
            message:
                'This form has an error. In "Story": Story default is too long: at most 10,000 characters. Open the form in the editor, correct it and save it. Then make the link.',
        })
    })

    test('keeps a link that it has, which a visitor still gets', async () => {
        const made = await publish({ enabled: true })
        await spoil(made.form)
        await change(made.id as string, { retention_days: 5 })
        expect(await live(made.token)).toMatchObject({
            definition: { fields: [{ key: 'a' }, { key: 'a' }] },
        })
    })
})

describe('livePublication', () => {
    const published = () => publish({ enabled: true })

    test('gives the publication, its form and the definition', async () => {
        const made = await published()
        expect(await live(made.token)).toMatchObject({
            publication: { id: made.id },
            form: { id: made.form },
            definition: { version: 1, pages: definition.pages },
        })
    })

    test('gives null for an unknown and an empty token', async () => {
        await published()
        expect(await live('x'.repeat(32))).toBeNull()
        expect(await live('')).toBeNull()
    })

    test('gives null for a publication that is off', async () => {
        const made = await publish()
        expect(await live(made.token)).toBeNull()
    })

    test('gives null for an archived form', async () => {
        const made = await published()
        await update(admin, 'core/forms', made.form, { archived: true })
        expect(await live(made.token)).toBeNull()
    })

    test('gives null for a form of another host', async () => {
        const made = await published()
        await admin.connection.call('core.probeRaw', { id: made.form, host: 'formsstub:widget' })
        expect(await live(made.token)).toBeNull()
    })

    test('gives null for a definition that cannot be read', async () => {
        const made = await published()
        await admin.connection.call('core.probeRaw', { id: made.form, definition: '{}' })
        expect(await live(made.token)).toBeNull()
    })
})
