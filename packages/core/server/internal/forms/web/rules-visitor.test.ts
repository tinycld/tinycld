// What a visitor of a web form can do to its destinations: a value of a visitor turns no rule off, a submission that
// did not arrive never shows as delivered, and the owner is told of a failure and of a limit.
import { globSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { solveChallenge } from '@tinycld/core/client/internal/lib/web-forms/pow-solver'
import { FAILED_RUNS_LIMIT } from '@tinycld/core/server/internal/automation/failed-runs'
import { POSTS } from '@tinycld/core/server/internal/automation/limits'
import type { FormDeliveries } from '@tinycld/core/server/internal/forms/web/deliveries'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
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
} from '@tinycld/core/server/internal/test-web-forms'
import { afterAll, beforeAll, expect, test } from 'vitest'

// A fictional package with a record action whose required field takes a value of the trigger
const WIDGETS = `
import { db, hooks, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
const text = { type: 'text' }
provideAutomation(
    'widgets',
    {
        actions: [
            {
                id: 'add-group',
                label: 'Add a group',
                kind: 'record-op',
                collection: 'user_groups',
                op: { type: 'create', set: { name: { param: 'name' }, description: 'x' } },
                params: [{ key: 'name', field: 'name' }],
            },
        ],
    },
    {
        server: { db, hooks, rpc },
        schema: { user_groups: { fields: { name: text, description: text } } },
    }
)
`

const posts: string[] = []
const sink = createServer(async (request, response) => {
    for await (const _ of request);
    posts.push(request.url ?? '')
    if (request.url === '/refuse') response.statusCode = 422
    response.end()
})
let sinkUrl: string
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
const ANSWERS: Row[] = ['name', 'email'].map(key => ({ ...field, key, label: key, kind: 'text' }))

let position = 0

async function saveRule(form: Form, action: Row) {
    const id = newId()
    await insert(admin, 'core/rules', {
        id,
        name: 'a destination',
        scope: 'org',
        owner: admin.id,
        position: ++position,
        trigger_ref: 'core:form-submitted',
        trigger_config: { form: form.id },
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ...action }],
        enabled: true,
    })
    return id
}

const webhook = (path: string) => ({
    ref: 'core:post-webhook',
    params: { url: `${sinkUrl}${path}` },
})

/** Submits with no wait for the jobs. */
async function submit(form: Form, answers: Row, { pow = false } = {}) {
    const stamp = await oldStamp(server, form)
    const proof = pow
        ? await solveChallenge(await (await server.fetch(`${form.path}/challenge`)).json())
        : undefined
    const body = {
        answers,
        files: {},
        clientId: newId(),
        stamp,
        website: '',
        ...(proof && { proof }),
    }
    const headers: Record<string, string> = proof ? { 'X-Form-Proof': JSON.stringify(proof) } : {}
    const sent = await submitForm(server, form, body, headers)
    expect(sent.status, await sent.clone().text()).toBe(200)
}

const settle = () => settleJobs(server, { expected: 'the probe' })

async function submitMany(count: number, form: Form, answers: Row, made: { pow?: boolean } = {}) {
    for (let i = 0; i < count; i++) await submit(form, answers, made)
    await settle()
}

async function statusesOf(rule: string) {
    const all = (await rows(admin, 'core/rule_runs')) as (Row & { results: { status: string }[] })[]
    return [...new Set(all.filter(run => run.rule === rule).map(run => run.results[0]?.status))]
}

/** How many submissions of the form the list shows in each state. */
async function statesOf(form: Form) {
    const submissions = query(
        forms.directory,
        'SELECT id FROM core_form_submissions WHERE form = ?',
        form.id
    ).map(row => String(row.id))
    const { runs } = (await admin.connection.call('core.formDeliveries', {
        form: form.id,
        submissions,
        detail: false,
    })) as FormDeliveries
    const counts: Record<string, number> = {}
    for (const { state } of runs) counts[state] = (counts[state] ?? 0) + 1
    return counts
}

const noticesOf = (form: Form) =>
    query(
        forms.directory,
        "SELECT body FROM core_notifications WHERE type = 'core.web_form.delivery_failed' AND user = ? AND record_id = ?",
        admin.id,
        form.id
    ).map(row => row.body)

const isOn = (rule: string) =>
    query(forms.directory, 'SELECT enabled FROM core_rules WHERE id = ?', rule)[0]?.enabled

/** Sets the count of failures in a row so that one more turns the rule off, with no runs to get there. */
function nearlyOff(rule: string) {
    withDatabase(server, database =>
        database
            .prepare('UPDATE core_rules SET failed_runs = ? WHERE id = ?')
            .run(FAILED_RUNS_LIMIT - 1, rule)
    )
}

function mailTo(address: string) {
    const [path] = globSync(join(forms.directory, '*/*/captured-mail.jsonl'))
    if (path === undefined) return 0
    return readFileSync(path, 'utf8')
        .split('\n')
        .filter(line => line !== '' && JSON.parse(line).to === address).length
}

// The next tests use the same set-up, so this one shows that it can turn a rule off
test('one real failure turns off a rule that is one failure below the limit', async () => {
    const form = await publishForm(admin, {}, ANSWERS)
    const rule = await saveRule(form, {
        ref: 'core:send-email',
        params: { to: '{{missing}}', subject: 'Thank you', body: 'We have it.' },
    })
    nearlyOff(rule)
    await submitMany(1, form, { name: 'Ann' })
    expect(isOn(rule)).toBe(0)
})

test('a wrong address of a visitor skips the auto-reply, and the rule stays on', async () => {
    const form = await publishForm(admin, { require_pow: true }, ANSWERS)
    const rule = await saveRule(form, {
        ref: 'core:send-email',
        params: { to: '{{fields.email}}', subject: 'Thank you', body: 'We have it.' },
    })
    nearlyOff(rule)
    await submitMany(2, form, { email: 'no address' }, { pow: true })
    expect.soft(await statusesOf(rule), 'the action is skipped').toEqual(['skipped'])
    expect.soft(isOn(rule), 'the rule is still on').toBe(1)
    expect.soft(await statesOf(form), 'none shows as delivered').toEqual({ skipped: 2 })
    // A skip for a value is no failure
    expect.soft(noticesOf(form)).toEqual([])
    await submit(form, { email: 'good@x.test' }, { pow: true })
    await settle()
    expect(mailTo('good@x.test'), 'the next good submission arrives').toBe(1)
})

test('a webhook that refuses a value shows as not delivered, is told, and keeps the rule on', async () => {
    const form = await publishForm(admin, {}, ANSWERS)
    const rule = await saveRule(form, webhook('/refuse'))
    nearlyOff(rule)
    await submitMany(2, form, { name: 'Ann' })
    expect(await statesOf(form)).toEqual({ failed: 2 })
    expect(isOn(rule), 'the rule is still on').toBe(1)
    expect(noticesOf(form)).toEqual(['a destination could not deliver a submission of Order.'])
})

test('a value that changes the path skips the webhook, and the rule stays on', async () => {
    const form = await publishForm(admin, {}, ANSWERS)
    const rule = await saveRule(form, webhook('/crm/{{fields.name}}'))
    nearlyOff(rule)
    await submitMany(2, form, { name: '..' })
    expect.soft(await statusesOf(rule), 'the action is skipped').toEqual(['skipped'])
    expect.soft(isOn(rule), 'the rule is still on').toBe(1)
    await submit(form, { name: 'good' })
    await settle()
    expect(
        posts.filter(path => path === '/crm/good'),
        'the next good submission arrives'
    ).toHaveLength(1)
})

test('an empty value of a required field skips a record action, and the rule stays on', async () => {
    const form = await publishForm(admin, {}, ANSWERS)
    // The name of a group is a required text, and the answer can be empty
    const rule = await saveRule(form, {
        ref: 'widgets:add-group',
        params: { name: '{{fields.name}}' },
    })
    nearlyOff(rule)
    await submitMany(2, form, { email: 'a@x.test' })
    expect.soft(await statusesOf(rule), 'the action is skipped').toEqual(['skipped'])
    expect.soft(isOn(rule), 'the rule is still on').toBe(1)
    await submit(form, { name: 'good group' })
    await settle()
    expect(
        query(forms.directory, "SELECT count(*) AS n FROM user_groups WHERE name = 'good group'"),
        'the next good submission arrives'
    ).toEqual([{ n: 1 }])
})

test('a submission that a limit of the hour stops is told, one time', async () => {
    const form = await publishForm(admin, {}, ANSWERS)
    const rule = await saveRule(form, webhook('/limit'))
    // The hour of the rule, as `budget.ts` keeps it, with one place left
    const set = await server.fetch('/api/core/probe/set', {
        method: 'POST',
        body: JSON.stringify({
            key: `budget:${POSTS.name}:rule:${rule}`,
            value: Array(POSTS.ofRule.count - 1).fill(Date.now()),
        }),
    })
    expect(set.status, await set.text()).toBe(200)
    await submitMany(3, form, { name: 'Ann' })
    expect(
        posts.filter(path => path === '/limit'),
        'the one place'
    ).toHaveLength(1)
    expect(await statesOf(form)).toEqual({ delivered: 1, skipped: 2 })
    expect(noticesOf(form), 'one notice').toEqual([
        'a destination did not deliver a submission of Order: it reached its limit for one hour.',
    ])
})
