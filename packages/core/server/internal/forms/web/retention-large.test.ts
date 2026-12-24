import { newId, type Row } from '@ferrobase/client'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The delete of old submissions whose rows are large. A run of the job has 16 MiB, and a row can be 900 KB.
const DAY = 24 * 60 * 60 * 1000
const field = { page: 'main', width: 'full', required: false, hidden: false }

const TABLE_FIELDS: Row[] = [
    {
        ...field,
        key: 't',
        label: 'Table',
        kind: 'table',
        columns: ['a', 'b'].map(key => ({ key, label: key, kind: 'text' })),
    },
]
// A table of many short cells takes far more memory than a text of its size. A row of the table has some 30 bytes
// besides its two cells
const tableAnswers = (bytes: number, rows: number) => {
    const cell = 'a'.repeat(Math.floor((bytes / rows - 30) / 2))
    return { t: Array.from({ length: rows }, (_, i) => ({ id: `${i}`, a: cell, b: cell })) }
}

let forms: Awaited<ReturnType<typeof startFormsServer>>
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    forms = await startFormsServer()
    clients = testClients(forms.server)
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

async function filled(fields: Row[], answers: Row, count: number) {
    const admin = await clients.signIn('admin')
    const form = await publishForm(admin, { retention_days: 1 }, fields)
    const stamp = await oldStamp(forms.server, form)
    for (let i = 0; i < count; i++) {
        const body = { answers, files: {}, clientId: newId(), stamp, website: '' }
        const response = await submitForm(forms.server, form, body)
        expect(response.status, await response.text()).toBe(200)
    }
    return form
}

const left = ({ publication }: Form) =>
    Number(
        query(
            forms.directory,
            'SELECT count(*) AS n FROM core_form_submissions WHERE publication = ?',
            publication
        )[0].n
    )

/** Makes the rows old, and runs the job of the next 03:30. */
async function night() {
    const now = (await forms.server.clock.advance(0)) + DAY
    await forms.server.clock.advance(DAY)
    const since = (now - 3.5 * 60 * 60 * 1000) % DAY
    await forms.server.clock.advance(DAY - since)
    await settleJobs(forms.server)
}

test.each([
    ['5 rows of 900 KB with a table', TABLE_FIELDS, tableAnswers(870_000, 4_900), 5],
    ['40 rows of 100 KB with a table', TABLE_FIELDS, tableAnswers(100_000, 1_100), 40],
])('%s go, and also the rows of the form after them', async (_, fields, answers, count) => {
    const large = await filled(fields, answers, count)
    // The job goes over the publications by their ids, so this one comes after the large one
    const later = await filled(TABLE_FIELDS, tableAnswers(1_000, 10), 1)

    await night()

    expect({ large: left(large), later: left(later) }).toEqual({ large: 0, later: 0 })
})

test('rows of the largest size with 100 files each go, with their files', async () => {
    const admin = await clients.signIn('admin')
    const form = await publishForm(admin, { retention_days: 1 })
    const created = await forms.server.clock.advance(0)
    const large = { client: 'large', count: 5, created, tableRows: 4_900, fileCount: 100 }
    await forms.submissions(form, large)

    await night()

    expect(left(form)).toBe(0)
    expect(query(forms.directory, 'SELECT id FROM core_form_submission_files')).toEqual([])
    expect(query(forms.directory, 'SELECT id FROM _files')).toEqual([])
})

test('the reads of one form that fail do not stop the form after it', async () => {
    const admin = await clients.signIn('admin')
    const failing = await publishForm(admin, { retention_days: 1 })
    const later = await publishForm(admin, { retention_days: 1 })
    const created = await forms.server.clock.advance(0)
    await forms.submissions(failing, { client: 'a', count: 1, created })
    await forms.submissions(later, { client: 'b', count: 1, created })

    const run = await forms.unreadable(failing, created + 2 * DAY)

    // It counts as a row that is left, so that a later round reads the form again
    expect(run).toEqual({ next: null, left: 1 })
    expect({ failing: left(failing), later: left(later) }).toEqual({ failing: 1, later: 0 })
})
