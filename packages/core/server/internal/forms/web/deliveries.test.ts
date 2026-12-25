import { globSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId } from '@ferrobase/client'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { settleJobs } from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    type FormsServer,
    oldStamp,
    publishForm,
    startFormsServer,
    submitForm,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FormDeliveries } from './deliveries'

let forms: FormsServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient
let form: Form

beforeAll(async () => {
    forms = await startFormsServer()
    clients = testClients(forms.server)
    admin = await clients.signIn('admin')
    form = await publishForm(admin)
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
})

let position = 0

async function saveRule(of: Form) {
    const id = newId()
    await insert(admin, 'core/rules', {
        id,
        name: 'a destination',
        scope: 'org',
        owner: admin.id,
        position: ++position,
        trigger_ref: 'core:form-submitted',
        trigger_config: { form: of.id },
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'New', body: 'One' } }],
        enabled: true,
    })
    return id
}

interface StoredRun {
    rule: string
    submission: string
    firedAt: number
    error?: string
    isOpen?: boolean
    matched?: boolean
    results?: { status: string; message?: string }[]
}

/** A run as the engine leaves it. No client can write one, so it goes into the database. */
function storeRun({ rule, submission, firedAt, ...run }: StoredRun) {
    const [path] = globSync(join(forms.directory, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path ?? '')
    database
        .prepare(
            `INSERT INTO core_rule_runs
                (id, rule, fired_at, finished_at, matched, error, results, collection, record_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'core/form_submissions', ?)`
        )
        .run(
            newId(),
            rule,
            firedAt,
            run.isOpen ? null : firedAt + 1,
            run.matched === false ? 0 : 1,
            run.error ?? null,
            JSON.stringify(run.results ?? [{ status: 'ok' }]),
            submission
        )
    database.close()
}

const read = async ({ connection }: SignedInClient, args: object) =>
    (await connection.call('core.formDeliveries', {
        form: form.id,
        detail: false,
        ...args,
    })) as FormDeliveries

const statesOf = ({ runs }: FormDeliveries) =>
    Object.fromEntries(runs.map(run => [`${run.submission} ${run.rule}`, run.state]))

test('gives the run of a real submission', async () => {
    const own = await publishForm(admin)
    const rule = await saveRule(own)
    const stamp = await oldStamp(forms.server, own)
    const body = { answers: { name: 'Ann' }, files: {}, clientId: newId(), stamp, website: '' }
    const sent = await submitForm(forms.server, own, body)
    expect(sent.status, await sent.text()).toBe(200)
    await settleJobs(forms.server, { expected: 'the probe' })
    const stored = await rows(admin, 'core/form_submissions')
    const submission = String(stored.find(row => row.form === own.id)?.id)

    const found = await read(admin, { form: own.id, submissions: [submission] })

    expect(found.runs).toEqual([
        { submission, rule, firedAt: expect.any(Number), state: 'delivered' },
    ])
})

test('gives the newest run per destination', async () => {
    const [first, second] = [await saveRule(form), await saveRule(form)]
    const submission = newId()
    storeRun({ rule: first, submission, firedAt: 1_000, error: 'down' })
    storeRun({ rule: first, submission, firedAt: 2_000 })
    storeRun({ rule: second, submission, firedAt: 3_000, results: [{ status: 'error' }] })

    const found = await read(admin, { submissions: [submission] })

    expect(statesOf(found)).toEqual({
        [`${submission} ${first}`]: 'delivered',
        [`${submission} ${second}`]: 'failed',
    })
})

test('a run error is not delivered, a run with no end is running', async () => {
    const [failed, running, unmatched, skipped] = [
        await saveRule(form),
        await saveRule(form),
        await saveRule(form),
        await saveRule(form),
    ]
    const submission = newId()
    storeRun({ rule: failed, submission, firedAt: 1_000, error: 'down', results: [] })
    storeRun({ rule: running, submission, firedAt: 1_000, isOpen: true, results: [] })
    storeRun({ rule: unmatched, submission, firedAt: 1_000, matched: false, results: [] })
    storeRun({ rule: skipped, submission, firedAt: 1_000, results: [{ status: 'skipped' }] })

    const found = await read(admin, { submissions: [submission] })

    expect(statesOf(found)).toEqual({
        [`${submission} ${failed}`]: 'failed',
        [`${submission} ${running}`]: 'running',
        [`${submission} ${unmatched}`]: 'unmatched',
        [`${submission} ${skipped}`]: 'delivered',
    })
})

test('gives no run of a destination of another form', async () => {
    const other = await publishForm(admin)
    const rule = await saveRule(other)
    const submission = newId()
    storeRun({ rule, submission, firedAt: 1_000 })

    expect((await read(admin, { submissions: [submission] })).runs).toEqual([])
})

test('gives the results and the error only for the open submission', async () => {
    const rule = await saveRule(form)
    const submission = newId()
    const results = [{ ref: 'core:notify', status: 'error', message: 'no title' }]
    storeRun({ rule, submission, firedAt: 1_000, error: 'it failed', results })

    const short = await read(admin, { submissions: [submission] })
    const full = await read(admin, { submissions: [submission], detail: true })

    expect(short.runs[0]).not.toHaveProperty('results')
    expect(short.runs[0]).not.toHaveProperty('error')
    expect(full.runs[0]).toMatchObject({ error: 'it failed', results })
})

test.each(['member', 'guest'] as const)('a %s is refused', async role => {
    const user = await clients.signIn(role)

    await expect(read(user, { submissions: [newId()] })).rejects.toMatchObject({
        code: 'rejected',
        reason: 'not_allowed',
    })
})
