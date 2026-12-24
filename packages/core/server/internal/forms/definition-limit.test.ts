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

const formOf = async (id: string) => (await rows(admin, 'core/forms')).find(form => form.id === id)

const create = async (definition: Row) => {
    const id = newId()
    await insert(admin, 'core/forms', {
        id,
        host: HOST,
        name: 'Order',
        slug: `order_${id.toLowerCase()}`,
        definition,
        is_default: false,
        archived: false,
        position: 1,
    })
    return id
}

const TOO_LARGE = { code: 'rejected', reason: 'definition_too_large', field: 'definition' }

/** A published form whose stored definition is above the limit, as one from before the limit. No hook lets one in. */
async function oldLargeForm(): Promise<Form & { definition: Row }> {
    const form = await publishForm(admin)
    const definition = largeDefinition('fields', 2 * DEFINITION_MAX_BYTES)
    const [path] = globSync(join(forms.directory, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path)
    database.exec('PRAGMA busy_timeout = 5000')
    database
        .prepare('UPDATE core_forms SET definition = ? WHERE id = ?')
        .run(JSON.stringify(definition), form.id)
    database.close()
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
        await expect(create(padded(1))).rejects.toMatchObject(TOO_LARGE)
        // Two bytes each, so the characters are within the limit
        await expect(create(padded(0, 'é'))).rejects.toMatchObject(TOO_LARGE)
        const id = await create(padded(0))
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
        await update(admin, 'core/forms', id, { archived: true, name: 'Old order' })
        expect(await formOf(id)).toMatchObject({ archived: true, name: 'Old order', definition })
        await update(admin, 'core/forms', id, { archived: false })
        expect(await formOf(id)).toMatchObject({ archived: false, definition })
    })

    test('refuses a smaller definition that is still too large', async () => {
        const { id, definition } = await oldLargeForm()
        const smaller = largeDefinition('fields', DEFINITION_MAX_BYTES + 10_000)
        await expect(
            update(admin, 'core/forms', id, { definition: smaller })
        ).rejects.toMatchObject(TOO_LARGE)
        expect((await formOf(id))?.definition).toEqual(definition)
    })
})

describe('at the limit, with each kind of large definition', () => {
    test.each(VARIANT_NAMES)('%s: save, public page and 50 forms', async variant => {
        const definition = largeDefinition(variant, DEFINITION_MAX_BYTES)
        const form = await publishForm(admin)
        await update(admin, 'core/forms', form.id, { definition })
        const changed = { ...definition, pages: [{ key: 'main', title: 'Other' }] }
        await update(admin, 'core/forms', form.id, { definition: changed })

        const shown = await forms.server.fetch(form.path)
        expect(shown.status).toBe(200)
        expect((await shown.json()).definition).toEqual(changed)

        // The call reads the default form of the host, and a new form reads the other ones
        for (let i = 0; i < 50; i++) await create(definition)
        const made = await admin.connection.call('core.ensureDefaultForm', { host: HOST })
        expect(made).toMatchObject({ form: expect.any(String) })
        await create(definition)
    })
})
