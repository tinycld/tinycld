import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { RULES_OF_PERSON } from '@tinycld/core/server/internal/automation/limits'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import {
    addPage,
    allowSql,
    makeScratchApp,
    removeSchedules,
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import {
    connectAs,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { nextRun, parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'
import { MAX_PATH } from '@tinycld/core/shared/internal/lib/notify/safe-path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// No client reads a secret, no package can import what reads it, and only raw SQL makes a rule of a package that is not
// installed. So the server code of core in the copy of the app does these, and registers a
// fictional package and a check of a rule.
const PROBE = `
import { db, hooks, jobs, kv, reject, rpc } from 'ferrobase:server'
import { provideAutomation, provideRuleCheck } from '@tinycld/core/server/automation/registry'
import { ruleSecret } from '@tinycld/core/server/internal/automation/stored-secret'

provideAutomation(
    'gadgets',
    {
        triggers: [
            {
                id: 'gadget-added',
                label: 'A gadget is added',
                collection: 'core/labels',
                on: 'create',
                extraFields: [{ key: 'total', label: 'Total', type: 'number' }],
            },
        ],
        actions: [
            {
                id: 'file',
                label: 'File it',
                kind: 'native',
                params: [
                    { key: 'label', type: 'relation', relationTarget: 'core/labels' },
                    { key: 'token', type: 'text', secret: true },
                    { key: 'size', type: 'select', options: ['small', 'large'] },
                    { key: 'count', type: 'number' },
                    { key: 'flag', type: 'boolean' },
                    { key: 'due', type: 'date' },
                ],
            },
            {
                id: 'paint',
                label: 'Paint it',
                kind: 'record-op',
                collection: 'core/labels',
                op: { type: 'update', target: 'trigger-record', set: { color: { param: 'color' } } },
                params: [{ key: 'color', field: 'color' }],
            },
        ],
    },
    {
        // The name of a function starts with the package of its objects
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {
            'core/labels': {
                fields: {
                    name: { type: 'text' },
                    color: { type: 'select', options: ['red', 'blue'] },
                },
            },
        },
        triggers: { 'gadget-added': { fields: () => [] } },
        actions: { file: { run: async () => {}, mayUseRecord: { label: async () => true } } },
    }
)

provideRuleCheck(async rule => {
    if (rule.name === 'needs proof') {
        throw reject('proof_required', 'This rule needs proof of work.', { field: 'actions' })
    }
    // What the check gets: the row as it is stored
    if (rule.name === 'show the row') {
        throw reject('row', rule.owner + ' ' + rule.actions[0].params.secret)
    }
})

jobs.define('probe-update', async ({ payload, db }) => {
    await db.update('core/rules', payload.id, payload.set)
})
jobs.define('probe-quiet', async ({ payload: { id, set, isNew }, db }) => {
    if (isNew) await db.create('core/rules', { id, ...set }, { record: false })
    else await db.update('core/rules', id, set, { record: false })
})
jobs.define('probe-refusal', async ({ payload: { id, set }, db }) => {
    const reason = await db.update('core/rules', id, set).then(() => 'no refusal', error => error.reason ?? String(error))
    await kv.set('refusal of ' + id, reason)
})

rpc.define('core.probeRules', async ({ op, id, uid, set, isNew }, ctx) => {
    const db = ctx.admin.db
    if (op === 'quiet') await jobs.enqueue('probe-quiet', { id, set, isNew })
    if (op === 'secrets') {
        const found = await db.find('core/rule_secrets', { where: { rule: { _eq: id } } })
        return found.map(({ action_uid, value }) => [action_uid, value]).sort()
    }
    if (op === 'secret') return ruleSecret(db, id, uid)
    if (op === 'admin') await db.update('core/rules', id, set)
    if (op === 'job') await jobs.enqueue('probe-update', { id, set })
    if (op === 'try') await jobs.enqueue('probe-refusal', { id, set })
    if (op === 'refusal') return kv.get('refusal of ' + id)
    if (op === 'raw') {
        await db.sql\`UPDATE core_rules SET trigger_ref = \${set.trigger_ref}, actions = \${set.actions} WHERE id = \${id}\`
    }
    return null
})
`

/** The limit of the copy of the app: the real one needs writes that a busy machine does not end in time. */
const MOST_RULES = 3

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let adminA: SignedInClient
let adminB: SignedInClient
let member: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    allowSql(app)
    // It would run a rule that a test makes due, and give it a new time
    removeSchedules(app)
    const limits = join(app.dir, 'packages/core/server/internal/automation/limits.ts')
    const text = readFileSync(limits, 'utf8')
    const start = 'const MOST_RULES = '
    if (!text.includes(`${start}${RULES_OF_PERSON.count}\n`)) {
        throw new Error(`${limits} has no '${start}'`)
    }
    writeFileSync(limits, text.replace(`${start}${RULES_OF_PERSON.count}`, start + MOST_RULES))
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    adminA = await clients.signIn('admin')
    adminB = await clients.signIn('owner')
    member = await clients.signIn('member')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const probe = (args: Record<string, unknown>) =>
    adminA.connection.call('core.probeRules', args) as Promise<unknown>
const secretsOf = (id: string) => probe({ op: 'secrets', id })

const NO_CONDITIONS = { match: 'all', groups: [] }
const notify = (title: string, uid = 'a') => ({ uid, ref: 'core:notify', params: { title } })
const webhook = (params: Record<string, string>, uid = 'a') => ({
    uid,
    ref: 'core:post-webhook',
    params,
})
const hook = (secret: string, uid = 'a') => webhook({ url: 'https://example.org', secret }, uid)
const fileIt = (params: Record<string, string>, uid = 'a') => ({
    uid,
    ref: 'gadgets:file',
    params,
})
const when = (field: string, op: string, value?: string | number) => ({
    match: 'all',
    groups: [{ match: 'all', conditions: [{ field, op, ...(value !== undefined && { value }) }] }],
})
type Conditions = ReturnType<typeof when> | typeof NO_CONDITIONS
const onUser = (conditions: Conditions) => ({ trigger_ref: 'core:user-added', conditions })
const onGadget = (conditions: Conditions) => ({ trigger_ref: 'gadgets:gadget-added', conditions })
const schedule = (cron: string) => ({ trigger_ref: 'core:schedule', trigger_config: { cron } })

const rule = (owner: string, values: Row = {}) => ({
    id: newId(),
    name: 'r',
    scope: 'org',
    owner,
    trigger_ref: 'core:manual',
    trigger_config: {},
    conditions: NO_CONDITIONS,
    actions: [notify('hello')],
    ...values,
})

async function make(client: SignedInClient, values: Row = {}) {
    const row = rule(client.id, values)
    await insert(client, 'core/rules', row)
    return row.id
}
const change = (client: SignedInClient, id: string, set: Row) =>
    update(client, 'core/rules', id, set)
/** A label that each user reads, for a param that names one. */
async function addLabel() {
    const id = newId()
    await insert(adminA, 'core/labels', { id, name: 'l', color: 'red', scope: 'shared' })
    return id
}

async function read(id: string, client = adminA) {
    const found = (await rows(client, 'core/rules')).find(row => row.id === id)
    if (found === undefined) throw new Error(`no rule ${id}`)
    return found as Row & { actions: { params: Record<string, string> }[] }
}

/** A write with no user. It runs in a job. */
async function serverChange(id: string, set: Row, seen: Row = set) {
    await probe({ op: 'job', id, set })
    await settleJobs(server)
    expect(await read(id)).toMatchObject(seen)
}

const refused = (reason: string, field: string) => ({ code: 'rejected', reason, field })
const nextOf = (cron: string) => {
    const parsed = parseCron(cron)
    if (parsed === null) throw new Error(`no schedule: ${cron}`)
    return nextRun(parsed, Date.now())
}

describe('the author of an organization rule', () => {
    test('a change of the name, the state or the position keeps the owner', async () => {
        const id = await make(adminA)
        await change(adminB, id, { name: 'renamed', enabled: false, position: 4 })
        expect(await read(id)).toMatchObject({ owner: adminA.id, name: 'renamed', position: 4 })
        // The same values are no change, also with the keys in another order
        await change(adminB, id, {
            trigger_ref: 'core:manual',
            trigger_config: {},
            conditions: { groups: [], match: 'all' },
            actions: [{ params: { title: 'hello' }, ref: 'core:notify', uid: 'a' }],
        })
        await change(adminB, id, { conditions: null, trigger_config: null })
        expect((await read(id)).owner).toBe(adminA.id)
    })

    test.each<[string, Row]>([
        ['actions', { actions: [notify('hi')] }],
        ['trigger', { trigger_ref: 'core:user-added' }],
        ['trigger config', { trigger_config: { form: 'f' } }],
        ['stop mark', { stop_processing: true }],
    ])('who changes the %s becomes the owner', async (_what, set) => {
        const id = await make(adminA)
        await change(adminB, id, set)
        expect((await read(id)).owner).toBe(adminB.id)
    })

    test.each<[string, Row]>([
        ['name', { name: 'renamed' }],
        ['state', { enabled: false }],
    ])('who changes only the %s becomes the owner when the old one is no admin any more', async (_what, set) => {
        const former = await clients.signIn('admin')
        const id = await make(former)
        const answer = await adminB.fetch(`/api/auth/admin/users/${former.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ role: 'member' }),
        })
        expect(answer.ok, await answer.text()).toBe(true)
        await change(adminA, id, set)
        expect((await read(id)).owner).toBe(adminA.id)
        // This one may run it, so the next save changes nothing
        await change(adminB, id, { name: 'again' })
        expect((await read(id)).owner).toBe(adminA.id)
    })

    test('who changes the conditions becomes the owner', async () => {
        const id = await make(adminA, onUser(NO_CONDITIONS))
        await change(adminB, id, { conditions: when('name', 'contains', 'x') })
        expect((await read(id)).owner).toBe(adminB.id)
    })

    test('nobody gives a rule away', async () => {
        const id = await make(adminA)
        await change(adminB, id, { owner: adminB.id })
        expect((await read(id)).owner).toBe(adminA.id)
        await change(adminB, id, { actions: [notify('hi')] })
        await change(adminB, id, { owner: adminA.id })
        expect((await read(id)).owner).toBe(adminB.id)
    })

    test('server code of a user with full authority gives no rule away, but sets the fields of the server', async () => {
        const id = await make(adminA)
        await probe({ op: 'admin', id, set: { owner: adminB.id, failed_runs: 3 } })
        expect(await read(id)).toMatchObject({ owner: adminA.id, failed_runs: 3 })
    })

    // Only the delete of a user gives a new owner: see `offboard.test.ts`
    test('a write with no user gives no rule away', async () => {
        const id = await make(adminA)
        await probe({ op: 'try', id, set: { owner: adminB.id } })
        await settleJobs(server)
        expect(await probe({ op: 'refusal', id })).toBe('rule_owner_fixed')
        expect((await read(id)).owner).toBe(adminA.id)
    })
})

describe('the fields of the server', () => {
    test('a client cannot set them', async () => {
        const id = await make(adminA, { failed_runs: 9, next_run_at: 1 })
        expect(await read(id)).toMatchObject({ failed_runs: 0, next_run_at: null })
        await serverChange(id, { failed_runs: 2 })
        await change(adminB, id, { failed_runs: 0, next_run_at: 1 })
        expect(await read(id)).toMatchObject({ failed_runs: 2, next_run_at: null })
    })

    test('turning a rule on sets the failures to none', async () => {
        const id = await make(adminA)
        await serverChange(id, { failed_runs: 5, enabled: false })
        await change(adminA, id, { name: 'x' })
        expect((await read(id)).failed_runs).toBe(5)
        await change(adminA, id, { enabled: true })
        expect((await read(id)).failed_runs).toBe(0)
    })

    test('a schedule has the time of its next run', async () => {
        const [yearly, monthly] = ['0 0 1 1 *', '0 0 1 * *']
        const id = await make(adminA, schedule(yearly))
        expect((await read(id)).next_run_at).toBe(nextOf(yearly))
        // A run that is due stays due
        await serverChange(id, { next_run_at: 60_000 })
        await change(adminA, id, { name: 'renamed', position: 2 })
        await change(adminA, id, { actions: [notify('hi')] })
        expect((await read(id)).next_run_at).toBe(60_000)
        await change(adminA, id, { trigger_config: { cron: monthly } })
        expect((await read(id)).next_run_at).toBe(nextOf(monthly))
        await change(adminA, id, { enabled: false })
        expect((await read(id)).next_run_at).toBeNull()
        await change(adminA, id, { enabled: true })
        expect((await read(id)).next_run_at).toBe(nextOf(monthly))
        await change(adminA, id, { trigger_ref: 'core:manual' })
        expect((await read(id)).next_run_at).toBeNull()
        const off = await make(adminA, { ...schedule(yearly), enabled: false })
        expect((await read(off)).next_run_at).toBeNull()
    })
})

describe('the time from which a rule works', () => {
    const enabledAt = async (id: string) => (await read(id)).enabled_at as number | null

    /** The time of the server for a rule, which is after `write` and before now. */
    async function setBy(id: string, write: () => Promise<unknown>) {
        const before = Date.now()
        await write()
        const at = await enabledAt(id)
        expect(at).toBeGreaterThanOrEqual(before)
        expect(at).toBeLessThanOrEqual(Date.now())
        return at
    }

    /** A time that no write of this test gives. The server code of a job can give one. */
    const OLD = 60_000

    test('a rule that is made on has it, and one that is made off gets it with the turn on', async () => {
        const id = newId()
        await setBy(id, () => insert(adminA, 'core/rules', rule(adminA.id, { id })))
        const off = await make(adminA, { enabled: false })
        expect(await enabledAt(off)).toBeNull()
        await setBy(off, () => change(adminA, off, { enabled: true }))
    })

    test('a client cannot set it', async () => {
        const id = newId()
        await setBy(id, () => insert(adminA, 'core/rules', rule(adminA.id, { id, enabled_at: 1 })))
        const at = await enabledAt(id)
        await change(adminA, id, { enabled_at: 1 })
        await change(adminB, id, { enabled_at: null })
        expect(await enabledAt(id)).toBe(at)
        const off = await make(adminA, { enabled: false, enabled_at: 1 })
        expect(await enabledAt(off)).toBeNull()
    })

    test('a new turn on and a changed trigger give a new time', async () => {
        const id = await make(adminA, { trigger_ref: 'core:user-added' })
        await serverChange(id, { enabled_at: OLD })
        await setBy(id, () => change(adminA, id, { trigger_ref: 'core:manual' }))
        await serverChange(id, { enabled_at: OLD })
        await setBy(id, () => change(adminA, id, { trigger_config: { form: 'f' } }))
        await serverChange(id, { enabled_at: OLD })
        await change(adminA, id, { enabled: false })
        expect(await enabledAt(id)).toBe(OLD)
        await setBy(id, () => change(adminA, id, { enabled: true }))
    })

    test('a change of what the rule does keeps it', async () => {
        const id = await make(adminA, onUser(NO_CONDITIONS))
        await serverChange(id, { enabled_at: OLD })
        await change(adminA, id, { name: 'renamed', position: 3, stop_processing: true })
        await change(adminA, id, { conditions: when('name', 'contains', 'x') })
        await change(adminA, id, { actions: [notify('hi')] })
        // The same trigger in another form
        await change(adminA, id, { trigger_ref: 'core:user-added', trigger_config: null })
        // Another admin becomes the owner
        await change(adminB, id, { actions: [notify('bye')] })
        expect(await read(id)).toMatchObject({ owner: adminB.id, enabled_at: OLD })
    })

    test('a server write with no audit entry has it too', async () => {
        const id = newId()
        const quiet = async (set: Row, isNew = false) => {
            await probe({ op: 'quiet', id, set, isNew })
            await settleJobs(server)
        }
        const { id: _id, ...values } = rule(adminA.id)
        await setBy(id, () => quiet(values, true))
        await quiet({ enabled: false })
        await quiet({ enabled_at: OLD })
        await setBy(id, () => quiet({ enabled: true }))
    })
})

describe('the checks', () => {
    test.each<[string, Row, string, string]>([
        ['no action', { actions: [] }, 'invalid_shape', 'actions'],
        ['actions that are no list', { actions: {} }, 'invalid_shape', 'actions'],
        [
            'an action with no uid',
            { actions: [{ ref: 'core:notify', params: { title: 'x' } }] },
            'invalid_shape',
            'actions.0.uid',
        ],
        [
            'a param that is a list',
            { actions: [{ uid: 'a', ref: 'core:notify', params: { title: ['x'] } }] },
            'invalid_shape',
            'actions.0.params.title',
        ],
        [
            'two actions with one uid',
            { actions: [notify('x'), notify('y')] },
            'duplicate_uid',
            'actions.1.uid',
        ],
        ['conditions of another form', { conditions: {} }, 'invalid_shape', 'conditions.match'],
        [
            'an empty group',
            onUser({ match: 'all', groups: [{ match: 'all', conditions: [] }] }),
            'invalid_shape',
            'conditions.groups.0.conditions',
        ],
        [
            'a condition with no value',
            onUser(when('name', 'equals')),
            'invalid_shape',
            'conditions.groups.0.conditions.0.value',
        ],
        [
            'a cron that is no text',
            { trigger_config: { cron: 5 } },
            'invalid_shape',
            'trigger_config.cron',
        ],
        ['an unknown trigger', { trigger_ref: 'stub:gone' }, 'unknown_trigger', 'trigger_ref'],
        ['a wrong cron', schedule('x'), 'invalid_cron', 'trigger_config.cron'],
        ['no cron', { trigger_ref: 'core:schedule' }, 'invalid_cron', 'trigger_config.cron'],
        [
            'a field that the trigger does not have',
            onUser(when('avatar', 'equals', 'x')),
            'unknown_field',
            'conditions.groups.0.conditions.0.field',
        ],
        [
            'a dynamic field of a trigger that has none',
            onUser(when('fields.total', 'equals', 'x')),
            'unknown_field',
            'conditions.groups.0.conditions.0.field',
        ],
        [
            'a field of a trigger with no record',
            { conditions: when('name', 'equals', 'x') },
            'unknown_field',
            'conditions.groups.0.conditions.0.field',
        ],
        [
            'an operator of another type',
            onUser(when('role', 'contains', 'x')),
            'invalid_operator',
            'conditions.groups.0.conditions.0.op',
        ],
        [
            'an operator of another type than the declared dynamic field',
            onGadget(when('fields.total', 'contains', 'x')),
            'invalid_operator',
            'conditions.groups.0.conditions.0.op',
        ],
        ...['contains', 'not_contains', 'starts_with'].map((op): [string, Row, string, string] => [
            `an empty text for ${op}`,
            onUser(when('name', op, '')),
            'value_required',
            'conditions.groups.0.conditions.0.value',
        ]),
        ...['is', 'is_not'].map((op): [string, Row, string, string] => [
            `an empty text for ${op}`,
            onUser(when('role', op, '')),
            'value_required',
            'conditions.groups.0.conditions.0.value',
        ]),
        ...[
            ['size', 'medium'],
            ['count', 'many'],
            ['count', '5 '],
            ['flag', 'yes'],
            ['due', 'tomorrow'],
            ['due', '2026-02-30'],
        ].map(([key = '', value = '']): [string, Row, string, string] => [
            `the ${key} '${value}'`,
            { actions: [fileIt({ label: 'l', [key]: value })] },
            'invalid_value',
            `actions.0.params.${key}`,
        ]),
        [
            'a value that the field of a param does not have',
            { actions: [{ uid: 'a', ref: 'gadgets:paint', params: { color: 'pink' } }] },
            'invalid_value',
            'actions.0.params.color',
        ],
        [
            'an unknown action',
            { actions: [{ uid: 'a', ref: 'stub:gone', params: {} }] },
            'unknown_action',
            'actions.0.ref',
        ],
        [
            'an unknown param',
            { actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'x', color: 'red' } }] },
            'unknown_param',
            'actions.0.params.color',
        ],
        [
            'a required param with only spaces',
            { actions: [notify('  ')] },
            'param_required',
            'actions.0.params.title',
        ],
        [
            'an empty relation',
            { actions: [fileIt({ label: '' })] },
            'param_required',
            'actions.0.params.label',
        ],
        [
            'the mark with no stored secret',
            { actions: [hook('__saved__')] },
            'secret_missing',
            'actions.0.params.secret',
        ],
    ])('refuse %s', async (_what, values, reason, field) => {
        await expect(make(adminA, values)).rejects.toMatchObject(refused(reason, field))
        // An update checks the same
        const id = await make(adminA)
        await expect(change(adminA, id, values)).rejects.toMatchObject(refused(reason, field))
    })

    test('accept a field of each kind that the server cannot know', async () => {
        await make(adminA, {
            trigger_ref: 'core:form-submitted',
            conditions: when('fields.anything', 'gt', 1),
        })
        await make(adminA, onGadget(when('fields.other', 'contains', 'x')))
        await make(adminA, onGadget(when('fields.total', 'gt', 1)))
        await make(adminA, onUser(when('role', 'is', 'admin')))
    })

    const linkTo = (url: string) => ({
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'x', url } }],
    })

    test.each([
        'https://example.org/a/widgets',
        '//example.org/a/widgets',
        'a/widgets',
        '/settings',
        '/api/core/x',
        '{{name}}',
        '/{{name}}',
        '/a{{name}}',
        '/p',
        '/p{{name}}/x',
        '/a/../api/x',
        '/a/{{name}}/%2e%2E/x',
        '/a//example.org',
        '/a\\x',
        '/a/x%2Fy',
    ])('refuse the link %s', async url => {
        await expect(make(adminA, linkTo(url))).rejects.toMatchObject({
            ...refused('invalid_url', 'actions.0.params.url'),
            message:
                'Enter a page of this app, such as /a/settings. A placeholder can only be after /a/ or /p/.',
        })
    })

    test.each(['/a/%{{name}}F', '/a/x?q=%2{{name}}'])('refuse the open escape in %s', async url => {
        await expect(make(adminA, linkTo(url))).rejects.toMatchObject({
            ...refused('invalid_url', 'actions.0.params.url'),
            message: 'In a link, write the sign % as %25.',
        })
    })

    test('refuse a link that is too long in each run', async () => {
        const longest = `/a/${'x'.repeat(MAX_PATH - 3)}`
        const tooLong = {
            ...refused('invalid_url', 'actions.0.params.url'),
            message: `A link has at most ${MAX_PATH} characters.`,
        }
        // With an empty value, the text of the rule stays
        for (const url of [`${longest}x`, `${longest}{{name}}x`]) {
            await expect(make(adminA, linkTo(url))).rejects.toMatchObject(tooLong)
        }
        for (const url of [longest, ` ${longest} `, `${longest}{{name}}`]) {
            await make(adminA, linkTo(url))
        }
    })

    test('accept a link to a page of the app, and no link', async () => {
        for (const url of [
            '/a',
            '/a/widgets',
            ' /a/widgets ',
            '/a/{{name}}',
            '/a?q={{name}}',
            '/a#{{name}}',
            '/p/form/{{ name }}?q=100%25',
            '/p/{{name}}',
            '',
            ' ',
        ]) {
            await make(adminA, linkTo(url))
        }
    })

    // The forms of the builder: a text, but a number as a number
    test('accept a value of the type of its param, an empty one and a placeholder', async () => {
        const values: Record<string, string | number | boolean>[] = [
            { size: 'small', count: -3, flag: false, due: '2026-02-28' },
            { size: '', count: '12', flag: 'true', due: '2026-02-28T10:00:00Z' },
            { size: '{{name}}', count: '{{ fields.total }}', flag: '', due: '{{created}}' },
        ]
        const label = await addLabel()
        for (const params of values) {
            await make(adminA, { actions: [{ ...fileIt({}), params: { label, ...params } }] })
        }
        const paint = { uid: 'a', ref: 'gadgets:paint', params: { color: 'red' } }
        await make(adminA, { actions: [paint] })
    })

    test('store one form for no conditions, and no key that no schema has', async () => {
        const id = await make(adminA, {
            conditions: null,
            actions: [{ ...notify('x'), label: 'extra' }],
        })
        const row = await read(id)
        expect(row.conditions).toEqual(NO_CONDITIONS)
        expect(row.actions).toEqual([notify('x')])
    })

    test('a change of the trigger checks the conditions again', async () => {
        const id = await make(adminA, onUser(when('name', 'equals', 'x')))
        await expect(change(adminA, id, { trigger_ref: 'core:manual' })).rejects.toMatchObject(
            refused('unknown_field', 'conditions.groups.0.conditions.0.field')
        )
    })

    test('a rule of a package that is gone can be renamed and turned off', async () => {
        const id = await make(adminA)
        const stored = [{ uid: 'a', ref: 'stub:gone', params: { old: 'x' } }]
        await probe({
            op: 'raw',
            id,
            set: { trigger_ref: 'stub:gone-added', actions: JSON.stringify(stored) },
        })
        await change(adminB, id, { name: 'still here', enabled: false })
        await change(adminB, id, { actions: stored })
        expect(await read(id)).toMatchObject({ name: 'still here', owner: adminA.id })
        // The action that the rule had stays, and a new one is checked
        await change(adminA, id, { actions: [...stored, notify('x', 'b')] })
        await expect(
            change(adminA, id, { actions: [{ ...stored[0], params: {} }] })
        ).rejects.toMatchObject(refused('unknown_action', 'actions.0.ref'))
        await expect(
            change(adminA, id, { conditions: when('a', 'is', 'x') })
        ).rejects.toMatchObject(refused('unknown_trigger', 'trigger_ref'))
    })

    test.each([
        'core:user-added',
        'gadgets:gadget-added',
    ])('refuse a personal rule for %s, whose records belong to nobody', async trigger_ref => {
        const never = refused('trigger_org_only', 'trigger_ref')
        const personal = { scope: 'personal' }
        await expect(make(member, { ...personal, trigger_ref })).rejects.toMatchObject(never)
        const off = { ...personal, trigger_ref, enabled: false }
        await expect(make(member, off)).rejects.toMatchObject(never)
        const id = await make(member, personal)
        await expect(change(member, id, { trigger_ref })).rejects.toMatchObject(never)

        // An update of a package can take the owner away from a trigger that a rule already has
        await probe({ op: 'raw', id, set: { trigger_ref, actions: '[]' } })
        await change(member, id, { name: 'renamed', enabled: false })
        await expect(change(member, id, { enabled: true })).rejects.toMatchObject(never)
        await remove(member, 'core/rules', id)
        await make(adminA, { trigger_ref })
    })

    test('a param that the definition lost stays with its action', async () => {
        const id = await make(adminA)
        const stored = [{ uid: 'a', ref: 'core:notify', params: { title: 'x', gone: 'y' } }]
        await probe({
            op: 'raw',
            id,
            set: { trigger_ref: 'core:manual', actions: JSON.stringify(stored) },
        })
        await change(adminA, id, {
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'z', gone: 'y' } }],
        })
        for (const [key, value] of [
            ['other', 'y'],
            ['gone', 'another'],
        ] as const) {
            const params = { title: 'z', [key]: value }
            await expect(
                change(adminA, id, { actions: [{ uid: 'a', ref: 'core:notify', params }] })
            ).rejects.toMatchObject(refused('unknown_param', `actions.0.params.${key}`))
        }
    })

    // As after an update of a package: the stored action has the old name, and an open page still sends it
    test('a renamed secret param takes no new text under its old name', async () => {
        const id = await make(adminA)
        const stored = [fileIt({ label: 'l', secret: '__saved__' })]
        await probe({
            op: 'raw',
            id,
            set: { trigger_ref: 'core:manual', actions: JSON.stringify(stored) },
        })
        await expect(
            change(adminA, id, { actions: [fileIt({ label: 'l', secret: 's3cret-new' })] })
        ).rejects.toMatchObject(refused('unknown_param', 'actions.0.params.secret'))
        expect(JSON.stringify(await read(id))).not.toContain('s3cret')
    })
})

describe('secrets', () => {
    test('nobody reads the secret of an organization rule, and a member not its actions', async () => {
        const id = await make(adminA, { actions: [hook('s3cret-one')] })
        for (const admin of [adminA, adminB]) {
            const seen = await read(id, admin)
            expect(JSON.stringify(seen)).not.toContain('s3cret')
            expect(seen.actions[0]?.params.secret).toBe('__saved__')
        }
        expect(await read(id, member)).not.toHaveProperty('actions')
        expect(await secretsOf(id)).toEqual([['a', 's3cret-one']])
        expect(await probe({ op: 'secret', id, uid: 'a' })).toBe('s3cret-one')
        expect(await probe({ op: 'secret', id, uid: 'b' })).toBeNull()
    })

    test('the mark keeps the secret, a new value replaces it, an empty value removes it', async () => {
        const id = await make(adminA, { actions: [hook('s3cret-one')] })
        const moved = webhook({ url: 'https://example.com', secret: '__saved__' })
        await change(adminA, id, { actions: [moved] })
        expect(await secretsOf(id)).toEqual([['a', 's3cret-one']])
        await change(adminA, id, { actions: [hook('s3cret-two')] })
        expect(await secretsOf(id)).toEqual([['a', 's3cret-two']])
        await change(adminA, id, { actions: [hook('')] })
        expect(await secretsOf(id)).toEqual([])
        expect((await read(id)).actions[0]?.params.secret).toBe('')
        await change(adminA, id, { actions: [hook('s3cret-three')] })
        await change(adminA, id, { actions: [webhook({ url: 'https://example.org' })] })
        expect(await secretsOf(id)).toEqual([])
    })

    test('the secret of an action that is gone goes with it', async () => {
        const id = await make(adminA, {
            actions: [hook('s3cret-one'), hook('s3cret-two', 'b')],
        })
        await change(adminA, id, { actions: [hook('__saved__', 'b')] })
        expect(await secretsOf(id)).toEqual([['b', 's3cret-two']])
    })

    test('an action never gets the secret of another action', async () => {
        const id = await make(adminA, { actions: [hook('s3cret-one')] })
        const label = await addLabel()
        await expect(
            change(adminA, id, { actions: [fileIt({ label, token: '__saved__' })] })
        ).rejects.toMatchObject(refused('secret_missing', 'actions.0.params.token'))
        await expect(
            change(adminA, id, { actions: [hook('__saved__', 'b')] })
        ).rejects.toMatchObject(refused('secret_missing', 'actions.0.params.secret'))
        expect(await secretsOf(id)).toEqual([['a', 's3cret-one']])
        await change(adminA, id, { actions: [fileIt({ label })] })
        expect(await secretsOf(id)).toEqual([])
    })

    test('the delete of a rule deletes its secrets', async () => {
        const id = await make(adminA, { actions: [hook('s3cret-one')] })
        await remove(adminB, 'core/rules', id)
        expect(await secretsOf(id)).toEqual([])
    })

    test('a rule that one write creates and deletes leaves no secret', async () => {
        const row = rule(adminA.id, { actions: [hook('s3cret-one')] })
        await adminA.connection.write(
            [
                { op: 'insert', collection: 'core/rules', row },
                { op: 'delete', collection: 'core/rules', id: row.id },
            ],
            { jsonFields: new Set(Object.keys(row)) }
        )
        expect(await secretsOf(row.id)).toEqual([])
    })

    test('a write of server code keeps the secret out of the row', async () => {
        const id = await make(adminA)
        await serverChange(id, { actions: [hook('s3cret-job')] }, { actions: [hook('__saved__')] })
        expect(await secretsOf(id)).toEqual([['a', 's3cret-job']])
    })

    test('a refused write changes no secret', async () => {
        const id = await make(adminA, { actions: [hook('s3cret-one')] })
        await expect(
            change(adminA, id, { name: 'needs proof', actions: [hook('s3cret-two')] })
        ).rejects.toMatchObject(refused('proof_required', 'actions'))
        expect(await secretsOf(id)).toEqual([['a', 's3cret-one']])
    })
})

describe('the checks of a package', () => {
    test('run for a write of a user, and not for one of a job', async () => {
        const proof = refused('proof_required', 'actions')
        await expect(make(adminA, { name: 'needs proof' })).rejects.toMatchObject(proof)
        const id = await make(adminA)
        await expect(change(adminA, id, { name: 'needs proof' })).rejects.toMatchObject(proof)
        await serverChange(id, { name: 'needs proof' })
    })

    // Else a rule that no longer passes could not be turned off
    test('do not run while the rule is off', async () => {
        const proof = refused('proof_required', 'actions')
        const off = await make(adminA, { name: 'needs proof', enabled: false })
        await expect(change(adminA, off, { enabled: true })).rejects.toMatchObject(proof)
        const on = await make(adminA)
        await serverChange(on, { name: 'needs proof' })
        await expect(change(adminA, on, { position: 1 })).rejects.toMatchObject(proof)
        await change(adminA, on, { enabled: false })
        await change(adminA, on, { position: 2 })
        expect(await read(on)).toMatchObject({ enabled: false, position: 2 })
    })

    test('get the row as it is stored', async () => {
        const id = await make(adminA, { actions: [hook('s3cret-one')] })
        await expect(
            change(adminB, id, { name: 'show the row', actions: [hook('s3cret-two')] })
        ).rejects.toMatchObject({ reason: 'row', message: `${adminB.id} __saved__` })
    })
})

describe('the number of rules of a person that are on for one trigger', () => {
    const count = MOST_RULES
    const reached = RULES_OF_PERSON.reached.replace(` ${RULES_OF_PERSON.count} `, ` ${count} `)
    const tooMany = { ...refused('too_many_rules', 'trigger_ref'), message: reached }
    const personal = { scope: 'personal' }
    const OTHER = schedule('0 0 1 1 *')

    /** Makes the rules in one write, which is one transaction. */
    async function makeMany(client: SignedInClient, length: number, values: Row = {}) {
        const made = Array.from({ length }, () => rule(client.id, { ...personal, ...values }))
        await client.connection.write(
            made.map(row => ({ op: 'insert', collection: 'core/rules', row })),
            { jsonFields: new Set(Object.keys(rule(client.id))) }
        )
        return made.map(({ id }) => id)
    }
    const countOf = async (client: SignedInClient) =>
        (await rows(client, 'core/rules')).filter(row => row.owner === client.id).length

    test('has a limit for each write that gives one more', async () => {
        const person = await clients.signIn('member')
        const [first = ''] = await makeMany(person, count)
        await expect(make(person, personal)).rejects.toMatchObject(tooMany)
        // A rule that is off or of another trigger is not counted, but it cannot become one more
        const off = await make(person, { ...personal, enabled: false })
        await expect(change(person, off, { enabled: true })).rejects.toMatchObject(tooMany)
        const other = await make(person, { ...personal, ...OTHER })
        await expect(change(person, other, { trigger_ref: 'core:manual' })).rejects.toMatchObject(
            tooMany
        )
        // At the limit, a rule can still change
        await change(person, first, { name: 'renamed' })
        await change(person, first, { enabled: false })
        await change(person, off, { enabled: true })
        await expect(change(person, first, { enabled: true })).rejects.toMatchObject(tooMany)
    })

    test('counts what is there after a write of many rules', async () => {
        const person = await clients.signIn('member')
        await expect(makeMany(person, count + 1)).rejects.toMatchObject(tooMany)
        expect(await countOf(person)).toBe(0)
        const [first = ''] = await makeMany(person, count)
        const off = await make(person, { ...personal, enabled: false })
        // The rule that goes on comes first
        await person.connection.write([
            { op: 'update', collection: 'core/rules', id: off, set: { enabled: true } },
            { op: 'update', collection: 'core/rules', id: first, set: { enabled: false } },
        ])
        expect((await read(off, person)).enabled).toBe(true)
    })

    test('two writes at one time do not pass it', async () => {
        const user = await server.signIn({ role: 'member' })
        // As the pages of a browser. On one connection, a write that a busy server ends is refused and not sent again
        // when a later write is stored before it
        const pages = await Promise.all(
            Array.from({ length: 4 }, async () => ({
                ...user,
                connection: await connectAs(server, user),
            }))
        )
        try {
            const [first] = pages
            if (first === undefined) throw new Error('no page is open')
            await makeMany(first, count - 1)
            const writes = await Promise.allSettled(pages.map(page => make(page, personal)))
            const failed = writes.filter(write => write.status === 'rejected')
            expect(failed.map(({ reason }) => reason)).toMatchObject(Array(3).fill(tooMany))
            expect(await countOf(first)).toBe(count)
        } finally {
            for (const { connection } of pages) connection.close()
        }
    })

    test('has no limit in a rule of the organization, and each person has an own number', async () => {
        const admin = await clients.signIn('admin')
        const person = await clients.signIn('member')
        await makeMany(admin, count)
        await makeMany(admin, count + 1, { scope: 'org' })
        await make(person, personal)
    })

    test('holds for a write of server code', async () => {
        const person = await clients.signIn('member')
        await makeMany(person, count)
        const off = await make(person, { ...personal, enabled: false })
        const another = await make(member, personal)
        for (const [id, set, reason] of [
            [off, { enabled: true }, 'too_many_rules'],
            [another, { owner: person.id }, 'rule_owner_fixed'],
        ] as const) {
            await probe({ op: 'try', id, set })
            await settleJobs(server)
            expect(await probe({ op: 'refusal', id })).toBe(reason)
        }
    })
})

describe('the audit log', () => {
    const entriesOf = async (id: string) =>
        (await rows(adminB, 'core/audit_logs')).filter(entry => entry.resource_id === id)

    test('has each change of an organization rule, and no secret', async () => {
        const id = await make(adminA, { name: 'Tell the team', actions: [hook('s3cret-one')] })
        await change(adminB, id, { actions: [hook('s3cret-two')] })
        await remove(adminB, 'core/rules', id)
        const entries = await entriesOf(id)
        expect(entries.map(entry => entry.verb).sort()).toEqual(['created', 'deleted', 'updated'])
        expect(entries.map(entry => entry.resource_label)).toEqual(Array(3).fill('Tell the team'))
        expect(JSON.stringify(entries)).not.toContain('s3cret')
    })

    // A manager reads the log, and cannot read the personal rule of a member
    test('does not show what a personal rule says', async () => {
        const values = {
            scope: 'personal',
            name: 'Private name',
            actions: [notify('Private text')],
        }
        const id = await make(member, values)
        await change(member, id, { name: 'Private again' })
        await remove(member, 'core/rules', id)
        const entries = await entriesOf(id)
        expect(entries).toHaveLength(3)
        expect(JSON.stringify(entries)).not.toContain('Private')
    })
})
