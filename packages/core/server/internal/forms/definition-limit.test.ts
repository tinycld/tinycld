import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import {
    largeDefinition,
    VARIANT_NAMES,
} from '@tinycld/core/server/internal/forms/fixtures/large-definitions'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { inTime as runInTime } from '@tinycld/core/server/internal/server-log'
import {
    type Form,
    oldStamp,
    publishForm,
    startFormsServer,
    submitForm,
} from '@tinycld/core/server/internal/test-web-forms'
import { DEFINITION_MAX_BYTES } from '@tinycld/core/shared/internal/lib/forms/definition-size'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const HOST = 'core:web_form'

let forms: Awaited<ReturnType<typeof startFormsServer>>
let clients: ReturnType<typeof testClients>
let admin: SignedInClient

beforeAll(async () => {
    forms = await startFormsServer()
    clients = testClients(forms.server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

// Each save goes through this. A hook that runs out of time shows at once, and not as a test that is silent for 30 s
const inTime = <T>(run: () => Promise<T>) => runInTime(forms.server, run)

const formOf = async (id: string) => (await rows(admin, 'core/forms')).find(form => form.id === id)

const create = async (definition: Row, slug?: string) => {
    const id = newId()
    await insert(admin, 'core/forms', {
        id,
        host: HOST,
        name: 'Order',
        slug: slug ?? `order_${id.toLowerCase()}`,
        definition,
        is_default: false,
        archived: false,
        position: 1,
    })
    return id
}

const TOO_LARGE = { code: 'rejected', reason: 'definition_too_large', field: 'definition' }

/** Past the server, for rows that no hook lets in, or that take too long through it. */
function withDatabase(work: (database: DatabaseSync) => void) {
    const [path] = globSync(join(forms.directory, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    try {
        database.exec('PRAGMA busy_timeout = 5000')
        work(database)
    } finally {
        database.close()
    }
}

/** A published form whose stored definition is above the limit, as one from before the limit. No hook lets one in. */
async function oldLargeForm(): Promise<Form & { definition: Row }> {
    const form = await inTime(() => publishForm(admin))
    const definition = largeDefinition('fields', 2 * DEFINITION_MAX_BYTES)
    withDatabase(database =>
        database
            .prepare('UPDATE core_forms SET definition = ? WHERE id = ?')
            .run(JSON.stringify(definition), form.id)
    )
    return { ...form, definition }
}

describe('the limit of a definition', () => {
    test('takes a definition of the limit, and refuses one byte more', async () => {
        const definition = largeDefinition('fields', DEFINITION_MAX_BYTES - 1_000)
        const free = DEFINITION_MAX_BYTES - JSON.stringify(definition).length
        // A label has at most 120 characters, and each one here has one
        const padded = (more: number, letter = 'a') => ({
            ...definition,
            fields: definition.fields.map((f, i) => {
                const added = Math.max(0, Math.min(119, free + more - i * 119))
                return { ...f, label: `a${letter.repeat(added)}` }
            }),
        })
        await inTime(() => expect(create(padded(1))).rejects.toMatchObject(TOO_LARGE))
        // Two bytes each, so the characters are within the limit
        await inTime(() => expect(create(padded(0, 'é'))).rejects.toMatchObject(TOO_LARGE))
        const id = await inTime(() => create(padded(0)))
        expect((await formOf(id))?.definition).toEqual(padded(0))
    })
})

describe('a stored form above the limit', () => {
    test('is read, and its public page takes answers', async () => {
        const form = await oldLargeForm()
        expect((await formOf(form.id))?.definition).toEqual(form.definition)

        const shown = await forms.server.fetch(form.path)
        expect(shown.status).toBe(200)
        const stamp = await oldStamp(forms.server, form)
        const body = { answers: {}, files: {}, clientId: newId(), stamp, website: '' }
        const response = await submitForm(forms.server, form, body)
        expect(response.status, await response.text()).toBe(200)
    })

    test('can be archived, renamed and put back', async () => {
        const { id, definition } = await oldLargeForm()
        await inTime(() => update(admin, 'core/forms', id, { archived: true, name: 'Old order' }))
        expect(await formOf(id)).toMatchObject({ archived: true, name: 'Old order', definition })
        await inTime(() => update(admin, 'core/forms', id, { archived: false }))
        expect(await formOf(id)).toMatchObject({ archived: false, definition })
    })

    test('refuses a smaller definition that is still too large', async () => {
        const { id, definition } = await oldLargeForm()
        const smaller = largeDefinition('fields', DEFINITION_MAX_BYTES + 10_000)
        const write = () => update(admin, 'core/forms', id, { definition: smaller })
        await inTime(() => expect(write()).rejects.toMatchObject(TOO_LARGE))
        expect((await formOf(id))?.definition).toEqual(definition)
    })
})

// The hook must not read the forms that have the name, and one query for each number takes more time than a hook has
test('a new form gets a free slug when 3,000 forms, 400 of them large, have the same name', async () => {
    const original = await inTime(() => create(largeDefinition('fields', DEFINITION_MAX_BYTES)))
    const small = JSON.stringify(largeDefinition('fields', 1_000))
    withDatabase(database => {
        database.exec('CREATE TEMP TABLE one AS SELECT * FROM core_forms WHERE false')
        database.exec('BEGIN IMMEDIATE')
        database.prepare('INSERT INTO one SELECT * FROM core_forms WHERE id = ?').run(original)
        for (let n = 1; n <= 3_000; n++) {
            if (n === 401) database.prepare('UPDATE one SET definition = ?').run(small)
            const slug = n === 1 ? 'same' : `same_${n}`
            database.prepare('UPDATE one SET id = ?, slug = ?').run(newId(), slug)
            database.exec('INSERT INTO core_forms SELECT * FROM one')
        }
        database.exec('COMMIT')
    })
    const id = await inTime(() => create(largeDefinition('fields', 1_000), 'same'))
    expect(await formOf(id)).toMatchObject({ slug: 'same_3001' })
    withDatabase(database => database.exec("DELETE FROM core_forms WHERE slug GLOB 'same*'"))
})

describe('at the limit, with each kind of large definition', () => {
    test.each(VARIANT_NAMES)('%s: save, public page and 50 forms', async variant => {
        const definition = largeDefinition(variant, DEFINITION_MAX_BYTES)
        const form = await inTime(() => publishForm(admin))
        await inTime(() => update(admin, 'core/forms', form.id, { definition }))
        const changed = { ...definition, pages: [{ key: 'main', title: 'Other' }] }
        await inTime(() => update(admin, 'core/forms', form.id, { definition: changed }))

        const shown = await forms.server.fetch(form.path)
        expect(shown.status).toBe(200)
        expect((await shown.json()).definition).toEqual(changed)

        // The call reads the default form of the host, and a new form reads the other ones
        await inTime(async () => {
            for (let i = 0; i < 50; i++) await create(definition)
        })
        const made = await inTime(() =>
            admin.connection.call('core.ensureDefaultForm', { host: HOST })
        )
        expect(made).toMatchObject({ form: expect.any(String) })
        await inTime(() => create(definition))
    })
})
