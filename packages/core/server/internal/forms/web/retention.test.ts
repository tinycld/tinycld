import { globSync } from 'node:fs'
import { newId, type Row } from '@ferrobase/client'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import {
    type Form,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
    uploadFile,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// The delete of the old submissions of a web form.
const DAY = 24 * 60 * 60 * 1000
// The hooks of one write have 100 ms of wall time. A busy machine passes that, and a row then stays until the next
// night, so these tests give the hooks more: the `before` hook of the probe that makes a delete slow, and the
// `beforeCommit` hook of automation, which runs one time for the 100 submissions of one transaction of the probe
const HOOK_LIMITS = {
    FERROBASE_SERVER_CODE_HOOK_LIMIT_MS: '4000',
    FERROBASE_SERVER_CODE_BEFORE_COMMIT_LIMIT_MS: '4000',
}

/** A server with a signed-in admin. */
async function start(env: Record<string, string> = {}) {
    const forms = await startFormsServer({ ...HOOK_LIMITS, ...env })
    const clients = testClients(forms.server)
    const admin = await clients.signIn('admin')

    const publish = (set: Row = {}) => publishForm(admin, set)
    const now = () => forms.server.clock.advance(0)
    const count = ({ publication }: Form) => {
        const [row] = query(
            forms.directory,
            'SELECT count(*) AS n FROM core_form_submissions WHERE publication = ?',
            publication
        )
        return Number(row.n)
    }
    /** Moves the clock, and waits for the jobs that are due then. */
    async function pass(ms: number) {
        await forms.server.clock.advance(ms)
        await forms.server.jobs.idle()
    }
    async function stop() {
        clients.close()
        await forms.stop()
    }
    return { forms, publish, now, count, pass, stop }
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
        const { forms, publish, count, pass } = app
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
        // One day old only after the clock moved, less one hour
        await forms.submissions(short, { client: 'new', count: 1, created: now + DAY + DAY / 24 })
        await forms.submissions(long, { client: 'kept', count: 1, created: now })

        const [row] = query(
            forms.directory,
            'SELECT f.file AS file FROM core_form_submission_files f ' +
                'JOIN core_form_submissions s ON s.id = f.submission WHERE s.publication = ?',
            short.publication
        )
        const admin = await server.signIn({ role: 'admin' })
        const download = () => admin.fetch(`/api/files/${row.file}`)
        expect((await download()).status).toBe(200)

        const blobs = () => globSync(`${forms.directory}/*/files/sha256/*/*/*`)
        expect(blobs()).toHaveLength(1)

        await pass(2 * DAY)

        expect(count(short)).toBe(1)
        expect(count(long)).toBe(1)
        expect(query(forms.directory, 'SELECT id FROM core_form_submission_files')).toEqual([])
        expect((await download()).status).toBe(404)
        expect(
            query(forms.directory, 'SELECT id FROM _files WHERE id = ?', String(row.file))
        ).toEqual([])
        // The bytes go with the next hourly sweep of the server. It is no job, so `idle` of the jobs does not wait for it
        await server.clock.advance(DAY / 24)
        await vi.waitFor(() => expect(blobs()).toEqual([]))
    })

    test('a row that is as old as the days of its publication stays', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const created = await app.now()
        await forms.submissions(form, { client: 'border', count: 1, created })

        await forms.prune(created + DAY)
        expect(count(form)).toBe(1)
        await forms.prune(created + DAY + 1)
        expect(count(form)).toBe(0)
    })

    test('a row that cannot be deleted does not hide the rows after it', async () => {
        const { forms, publish, count } = app
        const form = await publish({ retention_days: 1 })
        const now = await app.now()
        // More than one batch of rows that stay, all older than the one that can go
        await forms.submissions(form, { client: 'stuck', count: 201, created: now })
        await forms.submissions(form, { client: 'free', count: 1, created: now + 1 })

        expect(await forms.prune(now + 2 * DAY)).toBeNull()

        expect(count(form)).toBe(201)
    })

    test('a delete that takes longer than one run goes on in a new run', async () => {
        const { forms, publish, count, pass } = app
        const form = await publish({ retention_days: 1 })
        // Over 12 s of deletes, and one run has 10 s: a run that does not stop by itself is cut, and waits
        await forms.submissions(form, { client: 'slow', count: 320, created: await app.now() })

        await pass(2 * DAY)

        expect(count(form)).toBe(0)
    })
})

describe('a run that is cut', () => {
    let app: Awaited<ReturnType<typeof start>>

    beforeAll(async () => {
        // Less than the time after which a run stops by itself
        app = await start({ FERROBASE_SERVER_CODE_CALL_LIMIT_MS: '3000' })
    })

    afterAll(async () => {
        await app?.stop()
    })

    test('runs again and deletes the rest', async () => {
        const { forms, publish, count, pass } = app
        const form = await publish({ retention_days: 1 })
        // Over 4 s of deletes, and one run has 3 s here
        await forms.submissions(form, { client: 'slow', count: 100, created: await app.now() })

        await pass(2 * DAY)
        const left = count(form)
        expect(left).toBeGreaterThan(0)
        expect(left).toBeLessThan(100)

        // The waits before the second and the third run of a job
        await pass(10_000)
        await pass(20_000)
        // The delete that the cut stopped fails like any other. When it was the last one of a run, that run ends well
        // with the row still there
        expect(count(form)).toBeLessThanOrEqual(1)
        // The next night takes it
        await pass(DAY)
        expect(count(form)).toBe(0)
    })
})
