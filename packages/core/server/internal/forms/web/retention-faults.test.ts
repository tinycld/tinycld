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

// The delete of old submissions when the server ends a run, and when the notice about it fails. Triggers in the database
// make these faults, because no hook can: it has a limit of its own, and a fault of the notice is in no hook.
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

// The text of the error has 14 MB, under the 16 MiB that one value can have, and a run has 16 MiB: the server ends the run, and no `catch` sees it. Not a delete that
// takes too long: the server cannot stop one, so its work takes longer than the test on a busy machine
const ENDLESS = `CREATE TRIGGER probe_delete BEFORE DELETE ON core_form_submissions
    WHEN OLD.client_id LIKE 'endless%'
    BEGIN SELECT RAISE(ABORT, hex(zeroblob(7000000))); END`
const REFUSED = `CREATE TRIGGER probe_delete BEFORE DELETE ON core_form_submissions
    WHEN OLD.client_id LIKE 'endless%'
    BEGIN SELECT RAISE(ABORT, 'the probe fails the delete'); END`
const NO_NOTICE = `CREATE TRIGGER probe_no_notice BEFORE INSERT ON _kv
    WHEN NEW.key LIKE 'forms.retention.told:%'
    BEGIN SELECT RAISE(ABORT, 'the probe fails the notice'); END`

let forms: Awaited<ReturnType<typeof startFormsServer>>
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    // The wall limit too: the call limit counts only the CPU time of the job, and the slow hook of a delete is none of it
    forms = await startFormsServer({
        FERROBASE_SERVER_CODE_CALL_LIMIT_MS: '1000',
        FERROBASE_SERVER_CODE_CALL_WALL_LIMIT_MS: '1000',
    })
    clients = testClients(forms.server)
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

function change(statement: string) {
    const [file] = globSync(`${forms.directory}/*/*/db/data.sqlite`)
    const database = new DatabaseSync(file)
    try {
        database.exec('PRAGMA busy_timeout = 20000')
        database.exec(statement)
    } finally {
        database.close()
    }
}

const now = () => forms.server.clock.advance(0)
/** A form with one old row for each client id, the first one the oldest. */
async function withOld(...clientIds: string[]) {
    const admin = await clients.signIn('admin')
    const form = await publishForm(admin, { retention_days: 1 })
    const created = (await now()) - 2 * DAY
    for (const [index, client] of clientIds.entries())
        await forms.submissions(form, { client, count: 1, created: created + index })
    return form
}

const left = ({ publication }: Form) =>
    query(
        forms.directory,
        'SELECT client_id FROM core_form_submissions WHERE publication = ? ORDER BY client_id',
        publication
    ).map(row => row.client_id)

const notices = ({ id }: Form) =>
    query(
        forms.directory,
        "SELECT id FROM core_notifications WHERE type = 'core.web_form.retention_failed' " +
            'AND record_id = ? AND user = (SELECT user FROM core_notifications LIMIT 1)',
        id
    ).length

async function pass(ms: number, expected?: string) {
    await forms.server.clock.advance(ms)
    await settleJobs(forms.server, { expected })
}
const night = async (expected?: string) =>
    pass(DAY - (((await now()) - 3.5 * HOUR) % DAY), expected)

test('a row at which the server ends each run keeps no other row, and the administrators hear of it', async () => {
    const form = await withOld('endless', 'free')
    const later = await withOld('free')
    change(ENDLESS)
    try {
        await night('out_of_memory')

        expect(left(later)).toEqual([])
        expect(left(form)).toEqual(['endless-0'])
        // Proof that the server ended the runs
        expect(forms.linesOf('because the server ended each run')).toHaveLength(1)
        change('DROP TRIGGER probe_delete')
        // The rounds get a fault that a run sees, so each one ends in its first try
        change(REFUSED)
        await pass(4 * HOUR)
        expect(notices(form)).toBe(1)
        expect(notices(later)).toBe(0)
    } finally {
        change('DROP TRIGGER probe_delete')
    }
    await night()
    expect(left(form)).toEqual([])
})

// A run again of the same job sees fewer rows than the run before it, so its writes are not at the same places. A write that
// the server takes for one that is done would leave its row with no error
test('a run that the server ends after some deletes leaves no row when it runs again', async () => {
    const admin = await clients.signIn('admin')
    const form = await publishForm(admin, { retention_days: 1 })
    // 40 ms for each delete, so 1.2 seconds of work, and a run has one second: the server ends one run at least. More rows
    // can need more runs on a slow machine than the job has tries
    const created = (await now()) - 2 * DAY
    await forms.submissions(form, { client: 'slow', count: 30, created })
    const cuts = () => forms.linesOf('job_attempt_failed', 'forms.retention.link').length
    const known = cuts()
    await forms.slow(HOUR)

    await night()

    // Proof that the server ended a run
    expect(cuts()).toBeGreaterThan(known)
    expect(left(form)).toEqual([])
})

test('a notice that fails stops no delete, is in the log, and comes after the next night', async () => {
    const form = await withOld('stuck', 'free')
    const later = await withOld('free')
    change(NO_NOTICE)
    try {
        await night()
        expect([left(form), left(later)]).toEqual([['stuck-0'], []])

        await pass(4 * HOUR, 'the probe fails the notice')
        expect(notices(form)).toBe(0)
        expect(forms.linesOf('forms.retention.check', 'job_failed')).toHaveLength(1)
    } finally {
        change('DROP TRIGGER probe_no_notice')
    }
    await night()
    await pass(4 * HOUR)
    expect(notices(form)).toBe(1)
})
