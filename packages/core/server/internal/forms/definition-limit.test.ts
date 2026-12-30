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
    oldStamp,
    publishForm,
    startFormsServer,
    submitForm,
} from '@tinycld/core/server/internal/test-web-forms'
import { DEFINITION_MAX_BYTES } from '@tinycld/core/shared/internal/lib/forms/definition-size'
import { utf8Size } from '@tinycld/core/shared/internal/lib/utf8-size'
import { ANSWERS_BYTES } from '@tinycld/core/shared/internal/lib/web-forms/answers-column'
import { MAX_ANSWERS_BYTES } from '@tinycld/core/shared/internal/lib/web-forms/submission'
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

/** The refusal of the server: the column has the limit, so no hook sees such a definition. */
const TOO_LARGE = { code: 'invalid_row', field: 'definition' }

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

// A visitor with no account writes the answers, so the column has a limit. The route has a smaller one of its own
test('the answers of a submission have a limit of bytes', async () => {
    const form = await inTime(() => publishForm(admin))
    expect(await forms.storeAnswers(form, ANSWERS_BYTES)).toBeNull()
    const refusal = { code: 'invalid_row', field: 'answers' }
    expect(await forms.storeAnswers(form, ANSWERS_BYTES + 1)).toEqual(refusal)
})

// The server adds the computed cells of a table to what the visitor sends, and the column takes both
describe('a submission with computed cells', () => {
    const computed = Array.from({ length: 20 }, (_, i) => ({
        key: `total_of_the_quantity_of_this_row_${i}`,
        label: 'Total',
        kind: 'computed',
        expression: { mul: [{ var: 'qty' }, 1] },
        decimals: 0,
    }))
    const table = {
        ...{ key: 't', label: 'Table', kind: 'table', page: 'main', width: 'full' },
        ...{ required: false, hidden: false },
        columns: [{ key: 'qty', label: 'Qty', kind: 'number' }, ...computed],
    }
    const rowsOf = (count: number) =>
        Array.from({ length: count }, (_, i) => ({ id: `${i}`, qty: 1 }))
    const storedBytes = (count: number) => {
        const cells = Object.fromEntries(computed.map(({ key }) => [key, 1]))
        return utf8Size(JSON.stringify({ t: rowsOf(count).map(row => ({ ...row, ...cells })) }))
    }

    async function submitRows(count: number) {
        const form = await inTime(() => publishForm(admin, {}, [table]))
        const stamp = await oldStamp(forms.server, form)
        const answers = { t: rowsOf(count) }
        const body = { answers, files: {}, clientId: newId(), stamp, website: '' }
        return { form, response: await submitForm(forms.server, form, body) }
    }

    test('above the limit of the column is refused at its longest field', async () => {
        expect(storedBytes(1_500)).toBeGreaterThan(ANSWERS_BYTES)
        const { response } = await submitRows(1_500)
        expect(response.status).toBe(400)
        const text = 'The answers are too long'
        expect((await response.json()).error).toMatchObject({
            code: 'answers_too_large',
            message: text,
            errors: { 'answers.t': text },
        })
    })

    test('just below the limit is stored', async () => {
        let count = 1_000
        while (storedBytes(count + 10) <= ANSWERS_BYTES) count += 10
        expect(storedBytes(count)).toBeGreaterThan(0.98 * ANSWERS_BYTES)
        const { form, response } = await submitRows(count)
        expect(response.status, await response.text()).toBe(200)
        const made = await rows(admin, 'core/form_submissions')
        expect(made.find(row => row.form === form.id)?.answers).toMatchObject({
            t: { length: count },
        })
    })
})

/**
 * The answers of the most bytes that a submit takes: rows of 2 cells of a table. A text with a character outside of
 * Latin-1, such as "€", takes the double of its memory.
 */
function largestAnswers() {
    const count = 4_990
    const rows = (euros: number) => {
        const cell = '€'.repeat(euros)
        return { t: Array.from({ length: count }, (_, i) => ({ id: `${i}`, a: cell, b: cell })) }
    }
    const free = MAX_ANSWERS_BYTES - utf8Size(JSON.stringify(rows(0)))
    return rows(Math.floor(free / (2 * count * utf8Size('€'))))
}

test('the largest submit that the limits permit is stored', async () => {
    const column = (key: string) => ({ key, label: key, kind: 'text' })
    const table = {
        ...{ key: 't', label: 'Table', kind: 'table', page: 'main', width: 'full' },
        ...{ required: false, hidden: false, columns: [column('a'), column('b')] },
    }
    const large = largeDefinition('fields', DEFINITION_MAX_BYTES - 500)
    const fields = [...large.fields, table]
    const form = await inTime(() => publishForm(admin, {}, fields))
    const stored = (await formOf(form.id))?.definition
    expect(utf8Size(JSON.stringify(stored))).toBeGreaterThan(0.95 * DEFINITION_MAX_BYTES)

    const answers = largestAnswers()
    expect(utf8Size(JSON.stringify(answers))).toBeGreaterThan(0.98 * MAX_ANSWERS_BYTES)
    const stamp = await oldStamp(forms.server, form)
    const body = { answers, files: {}, clientId: newId(), stamp, website: '' }
    const response = await submitForm(forms.server, form, body)
    expect(response.status, await response.text()).toBe(200)
    const made = await rows(admin, 'core/form_submissions')
    expect(made.find(row => row.form === form.id)?.answers).toMatchObject({
        t: { length: answers.t.length },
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
