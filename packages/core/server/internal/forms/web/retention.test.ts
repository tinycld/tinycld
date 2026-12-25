import { globSync } from 'node:fs'
import { newId, type Row } from '@ferrobase/client'
import { testClients, update } from '@tinycld/core/server/internal/schema-client'
import { settleJobs, untilPasses } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
    uploadFile,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// The delete of the old submissions of a web form.
const DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000
// The clock of the server also moves in real time, and a busy machine can take seconds between two steps
const MARGIN = MINUTE / 2
// The waits before the later rounds of the job
const ROUNDS = [1, 5, 15, 60].map(minutes => minutes * MINUTE)

/** A server with a signed-in admin. */
async function start(env?: Record<string, string>) {
    const forms = await startFormsServer(env)
    const clients = testClients(forms.server)
    const admin = await clients.signIn('admin')

    const publish = (set: Row = {}) => publishForm(admin, set)
    const setDays = ({ publication }: Form, days: number) =>
        update(admin, 'core/form_publications', publication, { retention_days: days })
    const now = () => forms.server.clock.advance(0)
    const count = ({ publication }: Form) => {
        const [row] = query(
            forms.directory,
            'SELECT count(*) AS n FROM core_form_submissions WHERE publication = ?',
            publication
        )
        return Number(row.n)
    }
    const clientIds = ({ publication }: Form) =>
        query(
            forms.directory,
            'SELECT client_id FROM core_form_submissions WHERE publication = ? ORDER BY client_id',
            publication
        ).map(row => row.client_id)
    /** Moves the clock, and waits for the jobs that are due then, also for the next try of one that failed. */
    async function pass(ms: number) {
        await forms.server.clock.advance(ms)
        await settleJobs(forms.server)
    }
    /** A busy machine can leave a row, which a later round then deletes. */
    async function rounds() {
        for (const wait of ROUNDS) await pass(wait)
    }
    /**
     * Moves the clock to the next 03:30, when the job runs. The next one is then a day away, so that the waits of
     * the rounds do not reach it.
     */
    async function night() {
        const since = (await now()) - 3.5 * 60 * MINUTE
        await pass(DAY - (since % DAY))
    }
    /** Moves the clock past the look of the server at the rows that stay, three hours after the first run of the night. */
    const check = () => pass(3 * 60 * MINUTE)
    /** The runs of the delete that wait. */
    const waiting = () =>
        query(forms.directory, "SELECT * FROM _jobs WHERE name = 'forms.retention.link'")
    async function stop() {
        clients.close()
        await forms.stop()
    }
    return {
        forms,
        publish,
        setDays,
        now,
        count,
        clientIds,
        pass,
        rounds,
        night,
        check,
        waiting,
        stop,
    }
}

describe('old submissions', () => {
    let app: Awaited<ReturnType<typeof start>>

    beforeAll(async () => {
        app = await start()
    })

    afterAll(async () => {
        await app?.stop()
    })

    test('go each night by the days of their own publication, with their files', async () => {
        const { forms, publish, count, pass, rounds } = app
        const { server } = forms
        const short = await publish({ retention_days: 1 })
        const long = await publish({ retention_days: 90 })

        const stamp = await oldStamp(server, short)
        const client = newId()
        const content = '%PDF-1.4\n%%EOF\n'
        const upload = { body: content, stamp, client, name: 'cv.pdf' }
        const sent = await uploadFile(server, short, 'cv', upload)
        const { ticket } = await sent.json()
        const submitted = await submitForm(server, short, {
            answers: { name: 'Ada' },
            files: { cv: [ticket] },
            clientId: client,
            stamp,
            website: '',
        })
        expect(submitted.status, await submitted.clone().text()).toBe(200)

        const now = await app.now()
        // More than two batches, all of one time
        await forms.submissions(short, { client: 'old', count: 450, created: now })
        // One day old only three hours after the clock moved, which is later than the last round
        await forms.submissions(short, { client: 'new', count: 1, created: now + DAY + DAY / 8 })
        await forms.submissions(long, { client: 'kept', count: 1, created: now })

        const [row] = query(
            forms.directory,
            'SELECT f.file AS file FROM core_form_submission_files f ' +
                'JOIN core_form_submissions s ON s.id = f.submission WHERE s.publication = ?',
            short.publication
        )
        // A new session for each request: the clock moves past the end of an access token
        const download = async () =>
            (await server.signIn({ role: 'admin' })).fetch(`/api/files/${row.file}`)
        expect((await download()).status).toBe(200)

        const blobs = () => globSync(`${forms.directory}/*/*/files/sha256/*/*/*`)
        expect(blobs()).toHaveLength(1)

        await pass(2 * DAY)
        await rounds()

        expect(count(short)).toBe(1)
        expect(count(long)).toBe(1)
        expect(query(forms.directory, 'SELECT id FROM core_form_submission_files')).toEqual([])
        expect((await download()).status).toBe(404)
        expect(
            query(forms.directory, 'SELECT id FROM _files WHERE id = ?', String(row.file))
        ).toEqual([])
        // The bytes go with the next hourly sweep of the server. It is no job, so `settleJobs` does not wait for it
        await server.clock.advance(DAY / 24)
        await untilPasses(() => expect(blobs()).toEqual([]))
    })

    test('a row that is as old as the days of its publication stays', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        await forms.submissions(form, { client: 'border', count: 1, created })

        await forms.prune(form, created + DAY)
        expect(count(form)).toBe(1)
        await forms.prune(form, created + DAY + 1)
        expect(count(form)).toBe(0)
    })

    test('more rows than one read can give go, also when they are of one time', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        await forms.submissions(form, { client: 'first', count: 1, created: created - 1 })
        await forms.submissions(form, { client: 'same', count: 1_001, created })
        await forms.submissions(form, { client: 'last', count: 1, created: created + 1 })

        await forms.prune(form, created + 2 * DAY)

        expect(count(form)).toBe(0)
    })

    test('a row stays when an admin makes the days longer during a run', async () => {
        const { forms, publish, clientIds } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        await forms.submissions(form, { client: 'row', count: 3, created })

        const run = await forms.longer(form, created + 2 * DAY, 90)

        expect(run).toEqual({ next: null, left: 0 })
        expect(clientIds(form)).toHaveLength(2)
    })

    test('each run deletes a row, also when its time is over after the read', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        // The first one stays, so a run that began at the start again would never reach the others
        await forms.submissions(form, { client: 'stuck', count: 1, created })
        await forms.submissions(form, { client: 'row', count: 2, created: created + 1 })

        let after: unknown = null
        for (const left of [3, 2, 1]) {
            after = (await forms.lateRun(form, created + 2 * DAY, after)).next
            expect(count(form)).toBe(left)
        }
        expect(await forms.lateRun(form, created + 2 * DAY, after)).toEqual({ next: null, left: 0 })
    })

    test('two runs at one time delete the rows together, and none counts as left', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        await forms.submissions(form, { client: 'row', count: 60, created })
        const failed = forms.linesOf('delete failed')

        const runs = await Promise.all([1, 2].map(() => forms.prune(form, created + 2 * DAY)))

        expect(runs).toEqual([1, 2].map(() => ({ next: null, left: 0 })))
        expect(count(form)).toBe(0)
        // A row that the other run deleted first is no fault
        expect(forms.linesOf('delete failed')).toEqual(failed)
    })

    test('a row that cannot be deleted does not hide the rows after it', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const now = await app.now()
        // More than one batch of rows that stay, all older than the one that can go
        await forms.submissions(form, { client: 'stuck', count: 201, created: now })
        await forms.submissions(form, { client: 'free', count: 1, created: now + 1 })

        expect((await forms.prune(form, now + 2 * DAY)).next).toBeNull()

        expect(count(form)).toBe(201)
    })

    test('a run tries each row once, and counts the rows that a passing error left', async () => {
        const { forms, publish, clientIds } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        const codes = ['storage', 'hook_timeout', 'server_busy', 'internal']
        for (const [index, client] of codes.entries()) {
            await forms.submissions(form, { client, count: 1, created: created + index })
        }

        const { run, tries } = await forms.failing(form, created + 2 * DAY)

        expect(run).toEqual({ next: null, left: 3 })
        expect(tries).toEqual(Object.fromEntries(codes.map(code => [`${code}-0`, 1])))
        expect(clientIds(form)).toHaveLength(4)
        // Not for the tests after this one
        await forms.prune(form, created + 2 * DAY)
    })

    test('a delete that takes longer than one run goes on in a new run', async () => {
        const { forms, publish, count, pass, rounds } = app
        const form = await publish({ retention_days: 1 })
        await forms.submissions(form, { client: 'slow', count: 140, created: await app.now() })
        // Longer than the 5 s after which a run stops and asks for a new one
        await forms.slow(5_300)

        await pass(2 * DAY)
        await rounds()

        expect(count(form)).toBe(0)
    })
})

describe('a row that a delete leaves', () => {
    let app: Awaited<ReturnType<typeof start>>

    beforeAll(async () => {
        app = await start()
    })

    afterAll(async () => {
        await app?.stop()
    })

    const lines = (text: string) => app.forms.linesOf(text)
    /** What the job itself writes. A try that a busy machine cut has a line too, and `settleJobs` looks at its error. */
    const linesOfJob = () =>
        lines('forms.retention').filter(line => !line.includes('job_attempt_failed'))

    /** An old row whose delete the probe fails. */
    async function oldRow(client: string) {
        const form = await app.publish({ retention_days: 1 })
        const created = (await app.now()) - 2 * DAY
        await app.forms.submissions(form, { client, count: 1, created })
        return form
    }

    test('by a passing error goes in a later round', async () => {
        const { forms, count, pass, rounds, night, waiting } = app
        const form = await oldRow('heavy')
        await forms.heavy(true)

        await night()
        expect(count(form)).toBe(1)
        const [first, ...others] = waiting()
        expect(others).toEqual([])
        expect(Number(first.run_at) - Number(first.created_at)).toBe(ROUNDS[0])

        await forms.heavy(false)
        const refusals = lines('hook_timeout').length
        await pass(ROUNDS[0])
        // The first later round deletes the row. Only a busy machine can keep it, and the log then has one more refusal
        const isRefused = lines('hook_timeout').length > refusals
        if (!isRefused) expect(count(form)).toBe(0)
        await rounds()
        expect(count(form)).toBe(0)
        expect(waiting()).toEqual([])
        expect(linesOfJob()).toEqual([])
    })

    test('after the last round waits for the next night, with one line in the log', async () => {
        const { forms, count, pass, rounds, night, waiting } = app
        const form = await oldRow('heavy')
        await forms.heavy(true)

        await night()
        for (const wait of ROUNDS) {
            expect(waiting()).toHaveLength(1)
            // The round has not run before its wait ends
            const [job] = waiting()
            await pass(wait - MARGIN)
            expect(waiting()).toEqual([job])
            expect(lines('rows were not deleted')).toEqual([])
            await pass(MARGIN)
        }

        expect(count(form)).toBe(1)
        expect(waiting()).toEqual([])
        expect(linesOfJob()).toHaveLength(1)
        expect(lines('rows were not deleted')).toHaveLength(1)

        await forms.heavy(false)
        await night()
        await rounds()
        expect(count(form)).toBe(0)
    })

    test('by a refusal makes no new round', async () => {
        const { count, night, waiting } = app
        const form = await oldRow('stuck')

        await night()

        expect(count(form)).toBe(1)
        expect(waiting()).toEqual([])
        expect(lines('delete failed').length).toBeGreaterThan(0)
    })
})

describe('the notice for the administrators', () => {
    let app: Awaited<ReturnType<typeof start>>

    beforeAll(async () => {
        app = await start()
    })

    afterAll(async () => {
        await app?.stop()
    })

    /** The notices of one admin about the form. */
    const notices = ({ id }: Form) =>
        query(
            app.forms.directory,
            "SELECT title, body, path FROM core_notifications WHERE type = 'core.web_form.retention_failed' " +
                'AND record_id = ? AND user = (SELECT user FROM core_notifications LIMIT 1)',
            id
        )

    test('comes one time while a fault lasts, and again for a new fault', async () => {
        const { forms, publish, now, count, night, rounds, check } = app
        const form = await publish({ retention_days: 1 })
        const oldRow = async () => {
            const created = (await now()) - 2 * DAY
            await forms.submissions(form, { client: 'heavy', count: 1, created })
        }
        await forms.heavy(true)
        await oldRow()

        // A passing error gets its rounds before anyone hears of it
        await night()
        await rounds()
        expect(notices(form)).toEqual([])
        await check()
        expect(notices(form)).toEqual([
            {
                title: 'Old submissions of "Order" are not deleted yet',
                body: expect.stringContaining('tries again each night'),
                path: `/a/settings/forms/${form.id}`,
            },
        ])

        await night()
        await check()
        expect(notices(form)).toHaveLength(1)

        // The fault ends, and then there is a new one
        await forms.heavy(false)
        await night()
        await rounds()
        expect(count(form)).toBe(0)
        // A row that gets old between the deletes and the look at the rows is no fault
        await forms.submissions(form, { client: 'new', count: 1, created: (await now()) - DAY })
        await check()
        await forms.heavy(true)
        await forms.submissions(form, {
            client: 'heavy2',
            count: 1,
            created: (await now()) - 2 * DAY,
        })
        await night()
        await check()
        expect(notices(form)).toHaveLength(2)
        await forms.heavy(false)
        await night()
        await check()
    })

    test('comes when the rows cannot be counted, after the last try', async () => {
        const { forms, publish, now } = app
        const form = await publish()
        const time = await now()

        expect(await forms.uncounted(form, time, false)).toBe('the probe fails this read')
        expect(notices(form)).toEqual([])

        expect(await forms.uncounted(form, time, true)).toBeNull()
        await settleJobs(forms.server)
        expect(notices(form)).toMatchObject([
            { title: 'Old submissions of "Order" could not be checked' },
        ])
    })

    test('comes for a row that is refused, and not for rows that only shorter days made old', async () => {
        const { forms, publish, now, night, check } = app
        const refused = await publish({ retention_days: 1 })
        const shorter = await publish({ retention_days: 90 })
        const created = (await now()) - 2 * DAY
        await forms.submissions(refused, { client: 'stuck', count: 1, created })
        await forms.submissions(shorter, { client: 'row', count: 1, created })

        await night()
        await app.setDays(shorter, 1)
        await check()

        expect(notices(refused)).toHaveLength(1)
        expect(notices(shorter)).toEqual([])
    })
})

describe('a run that is cut', () => {
    let app: Awaited<ReturnType<typeof start>>

    beforeAll(async () => {
        // Less than the time after which a run stops by itself
        // The wall limit too: the call limit counts only the CPU time of the job, and the slow hook of a delete is none of it
        app = await start({
            FERROBASE_SERVER_CODE_CALL_LIMIT_MS: '3000',
            FERROBASE_SERVER_CODE_CALL_WALL_LIMIT_MS: '3000',
        })
    })

    afterAll(async () => {
        await app?.stop()
    })

    test('runs again and deletes the rest', async () => {
        const { forms, publish, count, rounds } = app
        const form = await publish({ retention_days: 1 })
        await forms.submissions(form, { client: 'slow', count: 90, created: await app.now() })
        // Longer than the 3 s that one run has here
        await forms.slow(3_300)

        await forms.server.clock.advance(2 * DAY)
        // Not `settleJobs`: this is the state between the run that was cut and the next one
        await forms.server.jobs.idle()
        const left = count(form)
        expect(left).toBeGreaterThan(0)
        expect(left).toBeLessThan(90)

        await settleJobs(forms.server)
        await rounds()
        expect(count(form)).toBe(0)
    })
})
