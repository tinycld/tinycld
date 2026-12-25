import { globSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { newId, type Row } from '@ferrobase/client'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import type { FormDeliveries } from '@tinycld/core/server/internal/forms/web/deliveries'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    settleJobs,
    type TestServer,
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import {
    type Form,
    type FormsServer,
    oldStamp,
    publishForm,
    query,
    startFormsServer,
    submitForm,
    uploadFile,
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

interface Post {
    path: string
    body: { record?: Record<string, unknown>; [key: string]: unknown }
}

const posts: Post[] = []
/** A path that begins with `/down` answers with a failure. */
const sink = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(chunk)
    const path = request.url ?? ''
    posts.push({ path, body: JSON.parse(Buffer.concat(chunks).toString()) })
    response.statusCode = path.startsWith('/down') ? 500 : 200
    response.end()
})
let sinkUrl: string

// A fictional package with an action that reads the files of a record. Its error shows them in the history
const WIDGETS = `
import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
provideAutomation(
    'widgets',
    { actions: [{ id: 'name-files', label: 'Name the files', kind: 'native', params: [] }] },
    {
        server: { db, hooks, rpc },
        schema: {},
        actions: {
            'name-files': {
                async run(ctx) {
                    const files = await ctx.files()
                    throw new Error(files.map(f => f.field + '=' + f.name).sort().join(' '))
                },
            },
        },
    }
)
`

let forms: FormsServer
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient

beforeAll(async () => {
    await new Promise<void>(resolve => sink.listen(0, '127.0.0.1', resolve))
    sinkUrl = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`
    const env = { FERROBASE_FETCH_ALLOW_CIDR: '127.0.0.1/32' }
    forms = await startFormsServer(env, { 'server/index.ts': WIDGETS })
    server = forms.server
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await forms?.stop()
    sink.close()
})

const field = { page: 'main', width: 'full', required: false, hidden: false }
const text = (key: string, label: string): Row => ({ ...field, key, label, kind: 'text' })
const option = (value: string) => ({ value, label: value })

const ANSWERS: Row[] = [
    text('name', 'Name'),
    text('email', 'Email'),
    {
        ...field,
        key: 'role',
        label: 'Role',
        kind: 'select',
        options: ['dev', 'design'].map(option),
    },
    { ...field, key: 'age', label: 'Age', kind: 'number' },
    { ...field, key: 'ok', label: 'Agreed', kind: 'toggle' },
    { ...field, key: 'cv', label: 'CV', kind: 'file', accept: [] },
    { ...field, key: 'todo', label: 'Todo', kind: 'checklist' },
]

const webhook = (path: string) => ({
    uid: 'a',
    ref: 'core:post-webhook',
    params: { url: `${sinkUrl}${path}` },
})
const email = (to: string, params: Record<string, string> = {}) => ({
    uid: 'a',
    ref: 'core:send-email',
    params: { to, subject: 'Thank you', body: 'We have it.', ...params },
})

let position = 0

async function saveRule(form: Form | null, values: Row = {}) {
    const id = newId()
    await insert(admin, 'core/rules', {
        id,
        name: 'a destination',
        scope: 'org',
        owner: admin.id,
        position: ++position,
        trigger_ref: 'core:form-submitted',
        trigger_config: form === null ? {} : { form: form.id },
        conditions: { match: 'all', groups: [] },
        actions: [webhook('/in')],
        enabled: true,
        ...values,
    })
    return id
}

type Run = Row & {
    id: string
    results: { status: string; message?: string }[]
    error: string | null
}

async function runsOf(rule: string) {
    const all = (await rows(admin, 'core/rule_runs')) as Run[]
    return all.filter(run => run.rule === rule)
}

/** Sends the form, and waits until the rules are done. A status of 500 of an address is a failure of a run. */
async function send(
    form: Form,
    answers: Record<string, unknown>,
    { pow = false, files = {} as Record<string, string> } = {}
) {
    const stamp = await oldStamp(server, form)
    const clientId = newId()
    const tickets: Record<string, string[]> = {}
    const proof = pow
        ? await solveChallenge(await (await server.fetch(`${form.path}/challenge`)).json())
        : undefined
    for (const [key, name] of Object.entries(files)) {
        const sent = await uploadFile(server, form, key, {
            body: 'text',
            name,
            type: 'text/plain',
            stamp,
            client: clientId,
        })
        tickets[key] = [String((await sent.json()).ticket)]
    }
    const body = { answers, files: tickets, clientId, stamp, website: '', ...(proof && { proof }) }
    const headers: Record<string, string> = proof ? { 'X-Form-Proof': JSON.stringify(proof) } : {}
    const sent = await submitForm(server, form, body, headers)
    expect(sent.status, await sent.clone().text()).toBe(200)
    await settleJobs(server, { expected: 'the probe' })
}

function capturedMail() {
    const [path] = globSync(join(forms.directory, '*/*/captured-mail.jsonl'))
    if (path === undefined) return []
    return readFileSync(path, 'utf8')
        .split('\n')
        .filter(line => line !== '')
        .map(line => JSON.parse(line) as Record<string, unknown>)
}

const noticesOf = (form: Form) =>
    query(
        forms.directory,
        "SELECT title, body, path FROM core_notifications WHERE type = 'core.web_form.delivery_failed' AND user = ? AND record_id = ?",
        admin.id,
        form.id
    )

const refusal = (reason: string, field: string) => ({ reason, field })

describe('the trigger of a web form', () => {
    test('gives each answer and the names of files as fields of the rule', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        const rule = await saveRule(form, { actions: [webhook('/fields')] })
        await send(
            form,
            { name: 'Ann', email: 'a@x.test', role: 'dev', age: 7, ok: true },
            { files: { cv: 'resume.txt' } }
        )
        expect((await runsOf(rule)).map(run => run.results[0]?.status)).toEqual(['ok'])
        const { record } = posts.find(post => post.path === '/fields')?.body ?? {}
        expect(record).toMatchObject({
            'fields.name': 'Ann',
            'fields.role': 'dev',
            'fields.age': 7,
            'fields.ok': true,
            'fields.cv': 'resume.txt',
        })
        expect(record).not.toHaveProperty('fields.todo')
    })

    test('gives the files of a submission to an action', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        const action = { uid: 'a', ref: 'widgets:name-files', params: {} }
        const rule = await saveRule(form, { actions: [action] })
        await send(form, { name: 'Ann' }, { files: { cv: 'resume.txt' } })
        expect((await runsOf(rule))[0]?.results).toMatchObject([{ message: 'cv=resume.txt' }])
    })

    test('runs a rule only for the form that it names, and never a rule with no form', async () => {
        const [first, second] = [await publishForm(admin), await publishForm(admin)]
        const named = await saveRule(first)
        const none = await saveRule(null)
        const other = await saveRule(second)
        await send(first, { name: 'Ann' })
        expect(await runsOf(named)).toHaveLength(1)
        expect(await runsOf(none)).toHaveLength(0)
        expect(await runsOf(other)).toHaveLength(0)
    })

    test('tests the conditions of a new rule on the submissions of its form only', async () => {
        const [first, second] = [await publishForm(admin), await publishForm(admin)]
        await send(first, { name: 'Ann' })
        await send(first, { name: 'Bob' })
        await send(second, { name: 'Ann' })
        const dryRun = (triggerConfig: object) =>
            admin.connection.call('core.automationDryRun', {
                trigger: 'core:form-submitted',
                triggerConfig,
                conditions: {
                    match: 'all',
                    groups: [
                        {
                            match: 'all',
                            conditions: [{ field: 'fields.name', op: 'equals', value: 'Ann' }],
                        },
                    ],
                },
                scope: 'org',
            })
        expect(await dryRun({ form: first.id })).toMatchObject({ total: 2, matches: [{}] })
        expect(await dryRun({})).toEqual({ total: 0, matches: [] })
    })
})

describe('a value of a visitor', () => {
    test('is never a header or a second recipient of an e-mail, and no template', async () => {
        const form = await publishForm(admin, { require_pow: true }, ANSWERS)
        const to = await saveRule(form, {
            actions: [
                email('{{fields.email}}', {
                    subject: 'About {{fields.name}}',
                    body: 'Hello {{fields.name}}',
                }),
            ],
        })
        const before = capturedMail().length
        await send(form, { email: 'a@x.test, eve@x.test', name: 'Ann' }, { pow: true })
        expect((await runsOf(to))[0]?.results).toMatchObject([
            { status: 'skipped', message: 'The recipient is not one email address.' },
        ])
        expect(capturedMail()).toHaveLength(before)

        const name = 'x\r\nBcc: eve@x.test {{fields.email}} <a href="http://evil.test">y</a>'
        await send(form, { email: 'a@x.test', name }, { pow: true })
        const mails = capturedMail().slice(before)
        expect(mails).toHaveLength(1)
        const [mail] = mails
        expect(mail).toMatchObject({ to: 'a@x.test' })
        expect(String(mail?.subject)).not.toMatch(/[\r\n]/)
        expect(mail?.text).toBe(`Hello ${name}`)
        expect(mail?.html ?? null).toBeNull()
    })

    test('is never a part of the path of a webhook', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        const rule = await saveRule(form, { actions: [webhook('/hooks/{{fields.name}}/x?q=1')] })
        await send(form, { name: 'a/b?c#d' })
        expect(posts.at(-1)?.path).toBe('/hooks/a%2Fb%3Fc%23d/x?q=1')
        const count = posts.length
        await send(form, { name: '..' })
        expect(posts).toHaveLength(count)
        const messages = (await runsOf(rule)).flatMap(run => run.results.map(r => r.message))
        expect(messages).toContain('A value of the record changes the path of the web address.')
    })
})

describe('a failed destination', () => {
    test('tells the administrators one time for a rule in 24 hours, with no answer', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        const rule = await saveRule(form, { name: 'Ledger', actions: [webhook('/down')] })
        await send(form, { name: 'a secret of a visitor' })
        await send(form, { name: 'another' })
        expect((await runsOf(rule)).map(run => run.results[0]?.status)).toEqual(['error', 'error'])
        expect(noticesOf(form)).toEqual([
            {
                title: 'A web form destination failed',
                body: 'Ledger could not deliver a submission of Order.',
                path: `/a/settings/forms/${form.id}`,
            },
        ])
        await server.clock.advance(25 * 60 * 60 * 1000)
        await settleJobs(server)
        admin = await clients.signIn('admin')
        const later = await publishForm(admin, {}, ANSWERS)
        await update(admin, 'core/rules', rule, { trigger_config: { form: later.id } })
        await send(later, { name: 'late' })
        expect(noticesOf(later)).toHaveLength(1)
    })

    test('is told one time when the same run is told two times', async () => {
        const form = await publishForm(admin)
        const rule = await saveRule(form, { name: 'Ledger' })
        const record = { id: newId(), form: form.id }
        const outcome = {
            rule: { id: rule, name: 'Ledger' },
            runId: newId(),
            record,
            matched: true,
            failed: true,
            limitReached: false,
        }
        const told = await server.fetch('/api/core/probe/tell-twice', {
            method: 'POST',
            body: JSON.stringify(outcome),
        })
        expect(told.status, await told.text()).toBe(200)
        await settleJobs(server, { expected: 'the probe' })
        expect(noticesOf(form)).toHaveLength(1)
    })

    test('is told for no run that had no failure', async () => {
        const form = await publishForm(admin)
        await saveRule(form)
        await send(form, { name: 'Ann' })
        expect(noticesOf(form)).toEqual([])
    })
})

describe('an e-mail to an address of a visitor needs proof of work', () => {
    const UNSAFE = refusal('unsafe_auto_reply', 'actions')
    const NEEDS_POW = refusal('auto_reply_needs_pow', 'require_pow')
    const reply = { actions: [email('{{ fields.email }}')] }

    test('for a rule that a user turns on', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        await expect(saveRule(form, reply)).rejects.toMatchObject(UNSAFE)
        const off = await saveRule(form, { ...reply, enabled: false })
        await expect(update(admin, 'core/rules', off, { enabled: true })).rejects.toMatchObject(
            UNSAFE
        )
        // A fixed address, and an answer in another place, are not at risk
        await saveRule(form, { actions: [email('boss@x.test', { body: '{{fields.email}}' })] })
        await update(admin, 'core/form_publications', form.publication, { require_pow: true })
        await update(admin, 'core/rules', off, { enabled: true })
        await remove(admin, 'core/rules', off)
    })

    test('for a link that turns the proof off, is new, or is turned on', async () => {
        const form = await publishForm(admin, { require_pow: true }, ANSWERS)
        const rule = await saveRule(form, { ...reply, name: 'Reply' })
        const change = (set: Row) => update(admin, 'core/form_publications', form.publication, set)
        await expect(change({ require_pow: false })).rejects.toMatchObject({
            ...NEEDS_POW,
            message: expect.stringContaining('"Reply"'),
        })
        // A form has one link, so a new one needs the old one gone
        await remove(admin, 'core/form_publications', form.publication)
        const link = { id: form.publication, form: form.id, enabled: true }
        await expect(insert(admin, 'core/form_publications', link)).rejects.toMatchObject(NEEDS_POW)
        await insert(admin, 'core/form_publications', { ...link, require_pow: true })
        // Another form, and a rule that is off, do not count
        const other = await publishForm(admin, { require_pow: true }, ANSWERS)
        await update(admin, 'core/form_publications', other.publication, { require_pow: false })
        await update(admin, 'core/rules', rule, { enabled: false })
        await change({ require_pow: false, enabled: false })
        await update(admin, 'core/rules', rule, { actions: [email('boss@x.test')], enabled: true })
        await change({ enabled: true })
        await change({ enabled: false })
        // Also a link that is off counts for a rule: its turn on would else be the only check left
        await expect(update(admin, 'core/rules', rule, reply)).rejects.toMatchObject(UNSAFE)
    })

    test('a link can always be turned off', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        const rule = await saveRule(form, { actions: [email('boss@x.test')] })
        // As a write with no user does: no check runs for it
        const [path] = globSync(join(forms.directory, '*/*/db/data.sqlite'))
        const database = new DatabaseSync(path ?? '')
        database
            .prepare('UPDATE core_rules SET actions = ? WHERE id = ?')
            .run(JSON.stringify(reply.actions), rule)
        database.close()
        await update(admin, 'core/form_publications', form.publication, { enabled: false })
        await expect(
            update(admin, 'core/form_publications', form.publication, { enabled: true })
        ).rejects.toMatchObject(NEEDS_POW)
    })

    test('a link is not opened when the rules are too many to read', async () => {
        const form = await publishForm(admin, { require_pow: true }, ANSWERS)
        const open = () =>
            update(admin, 'core/form_publications', form.publication, { require_pow: false })
        const [on] = query(
            forms.directory,
            "SELECT count(*) AS count FROM core_rules WHERE trigger_ref = 'core:form-submitted' AND enabled = 1"
        )
        // Long texts, so that the read has the size of real rules
        const actions = [email('boss@x.test', { body: 'a'.repeat(2_000) })]
        const first = await saveRule(await publishForm(admin), { actions })
        // Copies in the database: a save of each of the 200 takes too long on a slow machine
        const copies = Array.from({ length: 200 - Number(on?.count) - 1 }, () => newId())
        withDatabase(forms.server, database => {
            database.exec('BEGIN')
            database
                .prepare('CREATE TEMP TABLE copy AS SELECT * FROM core_rules WHERE id = ?')
                .run(first)
            const rename = database.prepare('UPDATE copy SET id = ?')
            const add = database.prepare('INSERT INTO core_rules SELECT * FROM copy')
            for (const id of copies) {
                rename.run(id)
                add.run()
            }
            database.exec('COMMIT')
        })
        await open()
        await update(admin, 'core/form_publications', form.publication, { require_pow: true })
        const oneMore = await saveRule(form, { actions })
        await expect(open()).rejects.toMatchObject(refusal('too_many_rules', 'require_pow'))
        for (const id of [first, oneMore]) await remove(admin, 'core/rules', id)
        withDatabase(forms.server, database => {
            const drop = database.prepare('DELETE FROM core_rules WHERE id = ?')
            database.exec('BEGIN')
            for (const id of copies) drop.run(id)
            database.exec('COMMIT')
        })
    })

    test('a check that cannot read the rules refuses the write', async () => {
        const form = await publishForm(admin, { require_pow: true }, ANSWERS)
        const rule = await saveRule(form)
        const [path] = globSync(join(forms.directory, '*/*/db/data.sqlite'))
        const database = new DatabaseSync(path ?? '')
        // The only way to a row that the query cannot read
        database.exec('PRAGMA ignore_check_constraints = 1')
        const set = database.prepare('UPDATE core_rules SET actions = ? WHERE id = ?')
        set.run('not JSON', rule)
        const change = update(admin, 'core/form_publications', form.publication, {
            require_pow: false,
        })
        await expect(change).rejects.toThrow()
        set.run('[]', rule)
        database.close()
        await update(admin, 'core/form_publications', form.publication, { require_pow: false })
    })
})

describe('the answers and names of a form', () => {
    test('a run fails when the definition of the form cannot be read', async () => {
        const form = await publishForm(admin, {}, ANSWERS)
        const rule = await saveRule(form)
        await send(form, { name: 'Ann' })
        const [first] = await runsOf(rule)
        const [path] = globSync(join(forms.directory, '*/*/db/data.sqlite'))
        const database = new DatabaseSync(path ?? '')
        database.prepare("UPDATE core_forms SET definition = '{}' WHERE id = ?").run(form.id)
        database.close()
        await admin.connection.call('core.automationRetry', {
            ruleId: rule,
            recordId: String((first as Run).record_id),
        })
        await settleJobs(server, { expected: 'the probe' })
        const again = (await runsOf(rule)).find(run => run.id !== first?.id)
        expect(again?.error).not.toBeNull()
        expect(again?.results ?? []).toEqual([])
    })

    test('a field with the name of a member of each object has no answer', async () => {
        const form = await publishForm(admin, {}, [text('constructor', 'Constructor')])
        const is_empty = { field: 'fields.constructor', op: 'is_empty' }
        const conditions = { match: 'all', groups: [{ match: 'all', conditions: [is_empty] }] }
        const rule = await saveRule(form, { conditions })
        await send(form, {})
        expect((await runsOf(rule)).map(run => run.matched)).toEqual([true])
    })

    test('a notice has the start of a long name of a rule', async () => {
        const form = await publishForm(admin)
        const name = 'x'.repeat(150)
        await saveRule(form, { name, actions: [webhook('/down')] })
        await send(form, { name: 'Ann' })
        expect(noticesOf(form)).toEqual([
            expect.objectContaining({
                body: `${'x'.repeat(100)} could not deliver a submission of Order.`,
            }),
        ])
    })
})

describe('at most 20 rules of one form are on', () => {
    /** A form with 20 rules that are on, and the first of them. */
    async function fullForm() {
        const form = await publishForm(admin)
        const first = await saveRule(form)
        for (let n = 1; n < 20; n++) await saveRule(form)
        return { form, first }
    }

    const refused = () => ({
        ...refusal('too_many_form_rules', 'enabled'),
        message: expect.stringContaining('"Order" has 20 rules that are on'),
    })

    test('for a rule that is made on, and a copy of a rule', async () => {
        const { form, first } = await fullForm()
        await expect(saveRule(form)).rejects.toMatchObject(refused())
        await expect(saveRule(form)).rejects.toMatchObject({
            message: expect.stringContaining('present limit'),
        })
        const stored = (await rows(admin, 'core/rules')).find(row => row.id === first)
        await expect(saveRule(form, { name: `${stored?.name} (copy)` })).rejects.toMatchObject(
            refused()
        )
        // One of the 20 can change, and a visitor can send
        await update(admin, 'core/rules', first, { name: 'renamed' })
        await send(form, { name: 'Ann' })
        expect(await runsOf(first)).toHaveLength(1)
    })

    // No call runs a rule of a form that is off: "Run now" is for rules with no record, and a retry needs a rule that is on
    test('for a rule that is turned on', async () => {
        const { form, first } = await fullForm()
        const off = await saveRule(form, { enabled: false })
        await expect(update(admin, 'core/rules', off, { enabled: true })).rejects.toMatchObject(
            refused()
        )
        await update(admin, 'core/rules', first, { enabled: false })
        await update(admin, 'core/rules', off, { enabled: true })
    })

    test('for a rule that changes to this form, or to the trigger of web forms', async () => {
        const { form } = await fullForm()
        const other = await publishForm(admin)
        const moved = await saveRule(other)
        await expect(
            update(admin, 'core/rules', moved, { trigger_config: { form: form.id } })
        ).rejects.toMatchObject(refused())
        const manual = await saveRule(null, {
            trigger_ref: 'core:manual',
            actions: [email('a@x.test')],
        })
        await expect(
            update(admin, 'core/rules', manual, {
                trigger_ref: 'core:form-submitted',
                trigger_config: { form: form.id },
            })
        ).rejects.toMatchObject(refused())
    })
})

describe('large answers', () => {
    /** A form with `count` texts, each filled to the 10,000 characters that one text takes. */
    async function sendLarge(count: number) {
        const keys = Array.from({ length: count }, (_, i) => `part_${i}`)
        const form = await publishForm(
            admin,
            {},
            keys.map(key => text(key, key))
        )
        const rule = await saveRule(form)
        await send(form, Object.fromEntries(keys.map(key => [key, 'a'.repeat(10_000)])))
        return { form, rule }
    }

    test('a submission of 250 KB runs its rules, and no job gets the answers', async () => {
        const { rule } = await sendLarge(25)
        const [run] = await runsOf(rule)
        expect(run?.results).toMatchObject([{ status: 'ok' }])
        const [jobs] = query(forms.directory, 'SELECT max(length(payload)) AS most FROM _jobs')
        // The one job with values is that of the next step
        expect(Number(jobs?.most)).toBeLessThan(10_000)
    })

    // The limit of the engine for the values of one run. The visitor chose the size, so the rule stays on
    test('a submission that is too large for a run shows as not delivered, and is told', async () => {
        const { form, rule } = await sendLarge(89)
        const [run] = await runsOf(rule)
        expect(run?.error).toMatch(/too large together/)
        const { runs } = (await admin.connection.call('core.formDeliveries', {
            form: form.id,
            submissions: [String(run?.record_id)],
            detail: false,
        })) as FormDeliveries
        expect(runs.map(({ state }) => state)).toEqual(['failed'])
        expect(noticesOf(form)).toHaveLength(1)
        const [stored] = query(forms.directory, 'SELECT enabled FROM core_rules WHERE id = ?', rule)
        expect(stored?.enabled).toBe(1)
    })
})
