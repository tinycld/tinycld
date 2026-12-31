import { globSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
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

// The delete of old submissions whose rows are large. A run of the job has 16 MiB, and a row has up to 1 MiB.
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
])('%s go, and also the rows of another form', async (_, fields, answers, count) => {
    const large = await filled(fields, answers, count)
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

// The reads of the job and of its check, as Ferrobase makes them of `db.aggregate`
const READS = {
    range: `EXPLAIN QUERY PLAN SELECT count(*), min(r.created), max(r.created) FROM core_form_submissions AS r
        WHERE r.publication = ? AND r.created >= ? AND r.created < ? LIMIT 2`,
    page: `EXPLAIN QUERY PLAN SELECT r.created, r.id, count(*) FROM core_form_submissions AS r
        WHERE r.publication = ? AND r.created >= ? AND r.created < ?
        GROUP BY r.created, r.id COLLATE BINARY
        ORDER BY r.created ASC NULLS FIRST, r.id COLLATE BINARY ASC NULLS FIRST LIMIT 1001`,
    check: `EXPLAIN QUERY PLAN SELECT count(*) FROM core_form_submissions AS r
        WHERE r.publication = ? AND r.created < ? LIMIT 2`,
}

test('the reads of the old rows take no answers from the table, with and without statistics', async () => {
    const admin = await clients.signIn('admin')
    const form = await publishForm(admin, { retention_days: 90 })
    const now = await forms.server.clock.advance(0)
    const cutoff = now - 90 * DAY
    await forms.submissions(form, { client: 'young', count: 60, created: now })
    await forms.submissions(form, { client: 'old', count: 60, created: cutoff - DAY })
    const [file] = globSync(`${forms.directory}/*/*/db/data.sqlite`)
    const database = new DatabaseSync(file)
    const plans = () => {
        const of = (statement: string, ...values: (string | number)[]) =>
            database
                .prepare(statement)
                .all(...values)
                .map(({ detail }) => detail)
        return {
            range: of(READS.range, form.publication, 0, cutoff),
            page: of(READS.page, form.publication, 0, cutoff),
            check: of(READS.check, form.publication, cutoff),
        }
    }
    // A read of the table takes the pages of the large answers too: 7,000 young rows of 870 KB took more than a run has
    const covered = [
        expect.stringMatching(/^SEARCH r USING COVERING INDEX \S+publication,created,id /),
    ]
    const expected = { range: covered, page: covered, check: covered }
    try {
        // Ferrobase makes statistics each day, so the plan of the second night can be another one than that of the first
        database.exec('PRAGMA busy_timeout = 20000; ANALYZE')
        expect(plans()).toEqual(expected)
        database.exec('DELETE FROM sqlite_stat1; ANALYZE sqlite_schema')
        expect(plans()).toEqual(expected)
    } finally {
        database.close()
    }
})
