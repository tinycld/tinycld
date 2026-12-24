import { globSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    publishForm,
    query,
    startFormsServer,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The delete of old submissions when there are more forms than one run of the night job starts, and the start for one
// of them always fails.
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
// With the two forms of the test: four runs of the night job
const EMPTY_FORMS = 30
// The 6th form of the night: the start of its delete fails each time
const FAULTY = String(5).padStart(26, '0')
// `probe_nights` gets each run of the night job that is enqueued
const TRIGGERS = `
    CREATE TRIGGER probe_faulty_form BEFORE INSERT ON _jobs
    WHEN NEW.name = 'forms.retention.link' AND instr(NEW.payload, '${FAULTY}') > 0
    BEGIN SELECT RAISE(ABORT, 'the probe fails the enqueue'); END;
    CREATE TABLE probe_nights (payload TEXT);
    CREATE TRIGGER probe_nights AFTER INSERT ON _jobs
    WHEN NEW.name = 'forms.retention'
    BEGIN INSERT INTO probe_nights VALUES (NEW.payload); END`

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

/**
 * Copies of a form with its publication, and no submissions. They are written into the database, because so many
 * writes of a client take minutes. Their ids are before those of the server, so the job comes to them first.
 */
function copyForm({ id, publication }: Form, count: number) {
    const [file] = globSync(`${forms.directory}/*/*/db/data.sqlite`)
    const database = new DatabaseSync(file)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        const read = (table: string, row: string) =>
            database.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(row) as Record<
                string,
                string | number | null
            >
        const form = read('core_forms', id)
        const made = read('core_form_publications', publication)
        const into = (table: string, columns: string[]) =>
            database.prepare(
                `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
            )
        const addForm = into('core_forms', Object.keys(form))
        const addPublication = into('core_form_publications', Object.keys(made))
        database.exec('BEGIN IMMEDIATE')
        for (let index = 0; index < count; index++) {
            const copy = String(index).padStart(26, '0')
            addForm.run(...Object.values({ ...form, id: copy, slug: `copy_${index}` }))
            addPublication.run(
                ...Object.values({
                    ...made,
                    id: copy,
                    form: copy,
                    token: String(index).padStart(32, 'a'),
                })
            )
        }
        database.exec('COMMIT')
        database.exec(TRIGGERS)
    } finally {
        database.close()
    }
}

const now = () => forms.server.clock.advance(0)
const count = ({ publication }: Form) =>
    query(
        forms.directory,
        'SELECT id FROM core_form_submissions WHERE publication = ?',
        publication
    ).length
const notices = ({ id }: Form) =>
    query(
        forms.directory,
        "SELECT id FROM core_notifications WHERE type = 'core.web_form.retention_failed' " +
            'AND record_id = ? AND user = (SELECT user FROM core_notifications LIMIT 1)',
        id
    ).length

async function pass(ms: number) {
    await forms.server.clock.advance(ms)
    await settleJobs(forms.server, { expected: 'the probe fails the enqueue' })
}
const night = async () => pass(DAY - (((await now()) - 3.5 * HOUR) % DAY))

test('a night reaches the last form and looks at its rows, also after a page that always fails', async () => {
    const admin = await clients.signIn('admin')
    const gone = await publishForm(admin, { retention_days: 1 })
    const stuck = await publishForm(admin, { retention_days: 1 })
    copyForm(gone, EMPTY_FORMS)
    const oldRow = async (form: Form, client: string) => {
        const created = (await now()) - 2 * DAY
        await forms.submissions(form, { client, count: 1, created })
    }
    await oldRow(gone, 'first')
    await oldRow(stuck, 'stuck')

    await night()
    expect([count(gone), count(stuck)]).toEqual([0, 1])
    await pass(3 * HOUR)
    expect([notices(gone), notices(stuck)]).toEqual([0, 1])
    // A new try of a page does not enqueue the next page again, also when that one has run. 32 forms are 4 pages, and
    // the last one enqueues a run that finds none
    const runs = query(forms.directory, 'SELECT payload FROM probe_nights').map(row => row.payload)
    expect([runs.length, new Set(runs).size]).toEqual([5, 5])
})
