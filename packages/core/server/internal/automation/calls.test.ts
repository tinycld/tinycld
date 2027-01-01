import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    type Role,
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
    type ScratchApp,
} from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
    withDatabase,
} from '@tinycld/core/server/internal/test-server'
import type { DryRunResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'

// A package cannot import the engine, which is internal. So the server code of core in the copy of the app registers fictional
// packages. `gadgets` has the objects of core. `widgets` is a real package, and gives its own objects through a global,
// because the packages of an app share the globals.
const PROBE = `
import { db, hooks, kv, reject, rpc } from 'ferrobase:server'
import { provideAutomation, provideRuleCheck } from '@tinycld/core/server/automation/registry'
import { startRun } from '@tinycld/core/server/internal/automation/engine'

const text = { type: 'text' }

provideAutomation(
    'gadgets',
    {
        triggers: [
            { id: 'label-added', label: 'Added', collection: 'core/labels', on: 'create', fields: ['name', 'user'], extraFields: [{ key: 'total', label: 'Total', type: 'number' }] },
            { id: 'label-broken', label: 'Broken', collection: 'core/labels', on: 'create' },
            { id: 'person-added', label: 'A person', collection: 'users', on: 'create', fields: ['name', 'email'] },
        ],
        actions: [{ id: 'stub', label: 'A stub', kind: 'native', params: [{ key: 'do', type: 'text' }] }],
    },
    {
        // The name of a function starts with the package of its objects
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {
            'core/labels': { fields: { name: text, color: text, scope: text, user: { type: 'relation', target: 'users' } } },
            users: { fields: { name: text, email: { ...text, hasReadRule: true } } },
        },
        triggers: {
            'label-added': {
                accepts: ({ name }) => name !== 'not accepted',
                wantsRule: ({ form }, { color }) => form === undefined || color === 'red',
                dryRunWhere({ form }) {
                    if (form === 'broken') throw new Error('a value')
                    if (form === 'gone') return null
                    if (form === 'no field') return { gone: { _eq: 1 } }
                    return form ? { name: { _eq: form } } : { color: { _neq: 'hidden' } }
                },
                fields: ({ record, ownerId }) => [{ key: 'total', label: 'Total', type: 'number', value: ownerId === record.user ? '12' : '0' }],
            },
            'label-broken': { accepts: ({ name }) => { throw reject('secret', name) } },
            // Each user has each person, so only the read rules decide
            'person-added': { owners: async (_record, { db }) => (await db.find('users')).map(({ id }) => id) },
        },
        actions: {
            stub: {
                async run({ params, signal }) {
                    if (!params.do.startsWith('hold')) return
                    while ((await kv.get('released ' + params.do)) === null) signal.throwIfAborted()
                },
            },
        },
    }
)

// Takes 500 ms on the clock of its job, and nobody waits for it. The \`Date\` of the server ignores a new \`now\`, so this
// puts another \`Date\` in its place
const useHalfSecond = () => {
    const before = Date
    const now = () => before.now() + 500
    const get = (target, key) => (key === 'now' ? now : target[key])
    globalThis.Date = new Proxy(before, { get })
}

globalThis.provideWidgets = server =>
    provideAutomation(
        'widgets',
        {
            triggers: [
                { id: 'part-added', label: 'A part', collection: 'widgets/parts', on: 'create', fields: ['title', 'pin'] },
                { id: 'part-shared', label: 'Shared', collection: 'widgets/parts', on: 'create', fields: ['title'], extraFields: [{ key: 'slow', label: 'Slow', type: 'text' }] },
                { id: 'part-of-all', label: 'Of all', collection: 'widgets/parts', on: 'create', fields: ['title'] },
            ],
        },
        {
            server,
            schema: {
                'widgets/parts': { fields: { title: text, pin: { ...text, hasReadRule: true }, owner: { type: 'relation', target: 'users' }, keeper: { type: 'relation', target: 'users' } } },
                users: { fields: { name: text } },
            },
            triggers: {
                'part-shared': {
                    ownerFields: ['keeper'],
                    owners: ({ owner, keeper }) => [owner, keeper],
                    // A condition asks for the text of the value, so the time goes by during the evaluation. No row can
                    // hold such a value, so only a rule that does not match may have it
                    fields({ config }) {
                        const slow = { toString: () => (useHalfSecond(), 'a text') }
                        return [{ key: 'slow', label: 'Slow', type: 'text', value: config.form === 'slow' ? slow : 'a text' }]
                    },
                },
                // Each job of an event asks it one time
                'part-of-all': {
                    async owners(_record, { db }) {
                        await kv.set('jobs of all', ((await kv.get('jobs of all')) ?? 0) + 1)
                        return (await db.find('users')).map(({ id }) => id)
                    },
                    wantsRule() {
                        useHalfSecond()
                        return true
                    },
                },
                'part-added': {
                    accepts({ title }) {
                        if (title === 'broken') throw new Error('broken')
                        return true
                    },
                    async onRun({ rule, matched, failed }) {
                        const key = 'ended ' + rule.id
                        await kv.set(key, [...((await kv.get(key)) ?? []), { matched, failed }])
                    },
                },
            },
        }
    )

provideRuleCheck(rule => {
    if (rule.enabled && rule.name === 'needs proof') {
        throw reject('proof_required', 'This rule needs proof of work.', { field: 'actions' })
    }
})

rpc.define('core.probeCalls', async ({ op, id, row, values, key, value, request }, { admin }) => {
    if (op === 'make') return admin.db.create('core/rules', row)
    if (op === 'set') return kv.set(key, value)
    if (op === 'get') return kv.get(key)
    if (op === 'delete run') return admin.db.delete('core/rule_runs', id)
    // Not all runs: the tests before this one have runs too
    if (op === 'count of records') {
        const measures = [{ fn: 'count', as: 'total' }]
        const [all] = await admin.db.aggregate('core/rule_runs', { where: { record_id: { _in: value } }, measures })
        return all.values.total
    }
    if (op === 'failures') return admin.db.sql\`UPDATE core_rules SET failed_runs = \${value} WHERE id = \${id}\`
    if (op === 'raw') return admin.db.sql\`UPDATE core_rules SET actions = \${value} WHERE id = \${id}\`
    if (op === 'start, then change') return admin.db.transaction(async tx => {
        await startRun(tx, request)
        await tx.update('core/rules', request.ruleId, values)
    })
})
`
const WIDGETS_SCHEMA = `
import { and, bool, collection, defineSchema, eq, inList, or, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    parts: collection({
        fields: { title: text(), pin: text(), owner: relation('users'), keeper: relation('users'), of_all: bool() },
        rules: { read: row => or(eq(row.owner, user.id), eq(row.keeper, user.id), eq(row.of_all, true)), create: () => and(), update: () => and(), delete: () => and() },
        fieldRules: { pin: { read: () => inList(user.role, ['owner', 'admin']), write: () => and() } },
    }),
})
`
const WIDGETS_SERVER = `
import { db, hooks, rpc } from 'ferrobase:server'
globalThis.provideWidgets({ db, hooks, rpc })
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let by: Record<Role, SignedInClient>

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': WIDGETS_SCHEMA, 'server/index.ts': WIDGETS_SERVER })
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    allowSql(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    by = {
        owner: await clients.signIn('owner'),
        admin: await clients.signIn('admin'),
        member: await clients.signIn('member'),
        guest: await clients.signIn('guest'),
    }
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

// A job that waits for its next try would write its runs in the middle of a later test
afterEach(() => settleJobs(server))

const probe = (args: Row) => by.owner.connection.call('core.probeCalls', args) as Promise<unknown>
const run = ({ connection }: SignedInClient, ruleId: unknown) =>
    connection.call('core.automationRun', { ruleId })
const retry = ({ connection }: SignedInClient, ruleId: unknown, recordId: unknown) =>
    connection.call('core.automationRetry', { ruleId, recordId })
const dryRun = ({ connection }: SignedInClient, request: Row, name = 'core.gadgetsDryRun') =>
    connection.call(name, { conditions: NO_CONDITIONS, ...request }) as Promise<DryRunResponse>

const NO_CONDITIONS = { match: 'all', groups: [] }
const when = (field: string, op: string, value: string | number) => ({
    match: 'all',
    groups: [{ match: 'all', conditions: [{ field, op, value }] }],
})
const stub = (what = 'nothing') => [{ uid: 'a', ref: 'gadgets:stub', params: { do: what } }]

const ruleRow = (owner: SignedInClient, values: Row = {}) => ({
    id: newId(),
    name: 'rule',
    scope: 'personal',
    owner: owner.id,
    trigger_ref: 'core:manual',
    conditions: NO_CONDITIONS,
    actions: stub(),
    ...values,
})
const makeRule = async (client: SignedInClient, values?: Row) =>
    (await insert(client, 'core/rules', ruleRow(client, values))).id
const ON_LABEL = { trigger_ref: 'gadgets:label-added' }

async function addLabel(client: SignedInClient, name = 'a label', color = 'red') {
    const row = { id: newId(), name, color, scope: 'personal', user: client.id }
    await insert(client, 'core/labels', row)
    return row.id
}

type Run = Row & { id: string; fired_at: number }
async function runsNow(client: SignedInClient, ruleId: string) {
    const all = (await rows(client, 'core/rule_runs')) as Run[]
    return all.filter(({ rule }) => rule === ruleId)
}
/** The runs of the rule when nothing is at work any more. */
async function runsOf(client: SignedInClient, ruleId: string) {
    await settleJobs(server)
    return runsNow(client, ruleId)
}
/** The run that the call starts, at its end. */
async function newRun(client: SignedInClient, ruleId: string, call: () => Promise<unknown>) {
    const before = new Set((await runsOf(client, ruleId)).map(({ id }) => id))
    expect(await call()).toEqual({ queued: true })
    const added = (await runsOf(client, ruleId)).filter(({ id }) => !before.has(id))
    expect(added).toHaveLength(1)
    return added[0]
}

const refusal = (reason: string, message?: string, field?: string) => ({
    code: 'rejected',
    reason,
    ...(message && { message }),
    ...(field && { field }),
})
/** What the caller sees of a refusal. */
const seenOf = (call: Promise<unknown>) =>
    call.then(
        () => 'ok',
        ({ code, reason, message, field }) => ({ code, reason, message, field })
    )
const OK = { ref: 'gadgets:stub', status: 'ok' }
const FORBIDDEN = expect.objectContaining(refusal('forbidden'))
const NOT_FOUND = expect.objectContaining(refusal('not_found'))

// [caller, own personal rule, personal rule of another person, rule of the organization]
const ACCESS = [
    ['owner', 'ok', NOT_FOUND, 'ok'],
    ['admin', 'ok', NOT_FOUND, 'ok'],
    ['member', 'ok', NOT_FOUND, FORBIDDEN],
    ['guest', FORBIDDEN, FORBIDDEN, FORBIDDEN],
] as const

/** A rule of each kind for the caller. The server makes them, because a guest cannot. */
async function rulesFor(role: Role, values: Row = {}) {
    const other = role === 'member' ? by.admin : by.member
    const made = [
        ruleRow(by[role], values),
        ruleRow(other, values),
        ruleRow(by.owner, { ...values, scope: 'org' }),
    ]
    for (const row of made) await probe({ op: 'make', row })
    return made.map(({ id }) => id)
}

describe('run now', () => {
    test.each(ACCESS)('%s', async (role, ...expected) => {
        for (const [index, id] of (await rulesFor(role)).entries()) {
            expect(await seenOf(run(by[role], id)), String(index)).toEqual(expected[index])
        }
    })

    test('does not tell if a rule of another person exists', async () => {
        const foreign = await makeRule(by.member)
        const answer = await seenOf(run(by.admin, foreign))
        expect(answer).toMatchObject(refusal('not_found', 'This rule does not exist.'))
        expect(await seenOf(run(by.admin, newId()))).toEqual(answer)
        expect(await seenOf(run(by.admin, 'no id'))).toEqual(answer)
    })

    test('starts one run, with no record', async () => {
        const id = await makeRule(by.member)
        expect(await newRun(by.member, id, () => run(by.member, id))).toMatchObject({
            matched: true,
            results: [OK],
            error: null,
            record_id: null,
        })
    })

    test('takes only a manual or scheduled rule', async () => {
        const onSchedule = { trigger_ref: 'core:schedule', trigger_config: { cron: '0 0 1 1 *' } }
        const scheduled = await makeRule(by.member, onSchedule)
        expect(await newRun(by.member, scheduled, () => run(by.member, scheduled))).toMatchObject({
            results: [OK],
        })
        const ofEvent = await makeRule(by.member, ON_LABEL)
        const message = 'Only a rule that runs by hand or on a schedule can run now.'
        await expect(run(by.member, ofEvent)).rejects.toMatchObject(refusal('not_manual', message))
        for (const args of [null, {}, { ruleId: 5 }]) {
            await expect(
                by.member.connection.call('core.automationRun', args)
            ).rejects.toMatchObject(refusal('bad_arguments'))
        }
    })

    test('runs a rule that is off, when it passes the checks of a save', async () => {
        const id = await makeRule(by.member, { enabled: false })
        expect(await newRun(by.member, id, () => run(by.member, id))).toMatchObject({
            results: [OK],
            error: null,
        })
        const proof = await makeRule(by.member, { enabled: false, name: 'needs proof' })
        const refused = refusal('proof_required', 'This rule needs proof of work.', 'actions')
        await expect(run(by.member, proof)).rejects.toMatchObject(refused)
        await expect(
            update(by.member, 'core/rules', proof, { enabled: true })
        ).rejects.toMatchObject(refused)

        const ofGone = await makeRule(by.member, { enabled: false })
        const gone = [{ uid: 'a', ref: 'gone:act', params: {} }]
        await probe({ op: 'raw', id: ofGone, value: gone })
        await expect(run(by.member, ofGone)).rejects.toMatchObject(
            refusal('unknown_action', 'This action is not available.', 'actions.0.ref')
        )
        for (const refusedRule of [proof, ofGone]) {
            expect(await runsOf(by.member, refusedRule)).toEqual([])
        }
    })

    // Else a user changes the rule in the short time between the call and its job, and passes no check
    test('checks a rule that is off again when the run starts', async () => {
        const id = await makeRule(by.member, { enabled: false })
        const request = { ruleId: id, record: null, depth: 0, evenIfOff: true }
        await probe({ op: 'start, then change', request, values: { name: 'needs proof' } })
        expect(await runsOf(by.member, id)).toMatchObject([
            { matched: false, results: [], error: 'This rule needs proof of work.' },
        ])
    })

    test('does not run a rule that got a trigger with a record before the run starts', async () => {
        const id = await makeRule(by.member)
        const request = { ruleId: id, record: null, depth: 0 }
        const values = { trigger_ref: 'widgets:part-added' }
        await probe({ op: 'start, then change', request, values })
        const error = 'This rule does not run by hand or on a schedule any more.'
        expect(await runsOf(by.member, id)).toMatchObject([{ matched: false, results: [], error }])
        expect(await probe({ op: 'get', key: `ended ${id}` })).toBeNull()
    })

    test('a second call starts no run while the first run is open', async () => {
        const id = await makeRule(by.member, { actions: stub('hold') })
        await run(by.member, id)
        for (let press = 0; press < 5; press++) {
            expect(await run(by.member, id)).toEqual({ queued: true })
        }
        expect(await runsNow(by.member, id)).toMatchObject([{ finished_at: null }])
        await probe({ op: 'set', key: 'released hold', value: true })
        expect(await runsOf(by.member, id)).toMatchObject([{ results: [OK] }])
        await newRun(by.member, id, () => run(by.member, id))
    })
})

describe('run again', () => {
    test.each(ACCESS)('%s', async (role, ...expected) => {
        // The label is of the owner of the personal rule. The rule of the organization runs for each label
        const labelOwner = role === 'guest' ? by.member : by[role]
        const ids = await rulesFor(role, ON_LABEL)
        const label = await addLabel(labelOwner)
        await settleJobs(server)
        for (const [index, id] of ids.entries()) {
            expect(await seenOf(retry(by[role], id, label)), String(index)).toEqual(expected[index])
        }
    })

    test('runs with the values of now', async () => {
        const id = await makeRule(by.member, {
            ...ON_LABEL,
            conditions: when('name', 'equals', 'good'),
        })
        const label = await addLabel(by.member, 'bad')
        expect(await runsOf(by.member, id)).toMatchObject([{ matched: false }])
        await update(by.member, 'core/labels', label, { name: 'good' })
        const again = () => retry(by.member, id, label)
        expect(await newRun(by.member, id, again)).toMatchObject({
            matched: true,
            results: [OK],
            record_id: label,
            trigger_summary: { name: 'good' },
        })
        // The history tells the caller that the conditions do not match now
        await update(by.member, 'core/labels', label, { name: 'bad again' })
        expect(await newRun(by.member, id, again)).toMatchObject({
            matched: false,
            error: null,
            trigger_summary: { name: 'bad again' },
        })
        // The trigger does not accept the record any more
        await update(by.member, 'core/labels', label, { name: 'not accepted' })
        expect(await newRun(by.member, id, again)).toMatchObject({
            matched: false,
            results: [],
            error: 'The record is gone, or this rule does not run for it.',
        })
    })

    test('does not run a rule that is off, or one with no record', async () => {
        const off = await makeRule(by.member, { ...ON_LABEL, enabled: false })
        const label = await addLabel(by.member)
        await expect(retry(by.member, off, label)).rejects.toMatchObject(
            refusal('rule_disabled', 'Turn this rule on to run it again.')
        )
        const manual = await makeRule(by.member)
        await expect(retry(by.member, manual, label)).rejects.toMatchObject(
            refusal('no_record', 'This rule does not run for a record.')
        )
    })

    test('needs a former run of the rule for the record', async () => {
        const id = await makeRule(by.member, ON_LABEL)
        const label = await addLabel(by.member)
        const [first] = await runsOf(by.member, id)
        const answer = await seenOf(retry(by.member, id, newId()))
        expect(answer).toMatchObject(
            refusal('not_found', 'This rule cannot run again for this record.')
        )
        expect(await seenOf(retry(by.member, id, 'no id'))).toEqual(answer)
        const foreign = await addLabel(by.admin)
        expect(await seenOf(retry(by.member, id, foreign))).toEqual(answer)
        // The run is gone, as after a prune
        await probe({ op: 'delete run', id: String(first?.id) })
        expect(await seenOf(retry(by.member, id, label))).toEqual(answer)
    })

    test('needs a record that the owner of a personal rule can read now', async () => {
        const ofPart = { trigger_ref: 'widgets:part-added' }
        const id = await makeRule(by.member, ofPart)
        const ofOrg = await makeRule(by.admin, { ...ofPart, scope: 'org' })
        const part = { id: newId(), title: 'bolt', pin: '1234', owner: by.member.id }
        await insert(by.member, 'widgets/parts', part)
        const again = () => retry(by.member, id, part.id)
        expect(await newRun(by.member, id, again)).toMatchObject({
            matched: true,
            trigger_summary: { title: 'bolt' },
        })
        // One text, with no value: another one would tell the member that the record exists
        const refused = {
            matched: false,
            results: [],
            trigger_summary: {},
            error: 'The record is gone, or this rule does not run for it.',
        }
        const ended = await probe({ op: 'get', key: `ended ${id}` })
        expect(ended).toContainEqual({ matched: true, failed: false })
        await update(by.member, 'widgets/parts', part.id, { owner: by.owner.id })
        expect(await newRun(by.member, id, again)).toMatchObject(refused)
        // Also when the code of the package fails for the record
        await update(by.owner, 'widgets/parts', part.id, { title: 'broken' })
        expect(await newRun(by.member, id, again)).toMatchObject(refused)
        await update(by.owner, 'widgets/parts', part.id, { title: 'bolt' })
        // A rule of the organization runs for each record
        const ofAdmin = () => retry(by.admin, ofOrg, part.id)
        expect(await newRun(by.admin, ofOrg, ofAdmin)).toMatchObject({ matched: true })
        await remove(by.owner, 'widgets/parts', part.id)
        expect(await newRun(by.member, id, again)).toMatchObject(refused)
        expect(await newRun(by.admin, ofOrg, ofAdmin)).toMatchObject(refused)
        // The rule is not about the record, so the package hears of no failure
        expect(await probe({ op: 'get', key: `ended ${id}` })).toEqual(ended)
    })

    test('has one open run for each record', async () => {
        const id = await makeRule(by.member, ON_LABEL)
        const labels = [await addLabel(by.member), await addLabel(by.member)]
        const before = (await runsOf(by.member, id)).length
        await update(by.member, 'core/rules', id, { actions: stub('hold again') })
        for (const label of [...labels, ...labels, ...labels]) {
            expect(await retry(by.member, id, label)).toEqual({ queued: true })
        }
        const open = (await runsNow(by.member, id)).filter(run => run.finished_at === null)
        expect(open.map(run => run.record_id).sort()).toEqual([...labels].sort())
        await probe({ op: 'set', key: 'released hold again', value: true })
        expect(await runsOf(by.member, id)).toHaveLength(before + 2)
        const [label] = labels
        await newRun(by.member, id, () => retry(by.member, id, label))
    })
})

// Many seconds of work with no limit, so also a fast machine passes the limit. The test server has the default limits of
// Ferrobase, which ends a job with 1 s of JS with no wait.
const SLOW_TEXT = `${'a'.repeat(999)}€`.repeat(300)
const SLOW = {
    match: 'any',
    groups: [
        {
            match: 'any',
            conditions: Array.from({ length: 100 }, (_, index) => ({
                field: 'title',
                op: 'contains',
                value: `${'a'.repeat(196)}#${100 + index}`,
            })),
        },
    ],
}

// For the trigger `part-shared`. The first condition uses the 500 ms of the rule on the clock of the call, and the second
// one finds that they are used.
const isSlow = { field: 'fields.slow', op: 'contains', value: 'nothing' }
const MOVES_THE_CLOCK = {
    trigger_config: { form: 'slow' },
    conditions: { match: 'all', groups: [{ match: 'any', conditions: [isSlow, isSlow] }] },
}

describe('conditions that take too long', () => {
    const TOO_LONG = {
        matched: false,
        results: [],
        error: 'The conditions of this rule take too long.',
    }

    // The one test with real slow conditions: it shows that a rule stops before Ferrobase ends its job. On a busy machine
    // the job can still pass a limit, and it then gets its next try
    test('end their own run, and the other rules of the event go on', async () => {
        const member = await clients.signIn('member')
        const ofPart = { trigger_ref: 'widgets:part-added' }
        const slow: string[] = []
        for (const failures of [0, 19]) {
            const id = await makeRule(member, { ...ofPart, conditions: SLOW, position: 1 })
            await probe({ op: 'failures', id, value: failures })
            slow.push(id)
        }
        const normal = { ...ofPart, conditions: when('title', 'contains', 'a€a') }
        // Before the slow ones, which use the time of the person
        const personal = await makeRule(member, { ...normal, position: 0 })
        const ofOrg = await makeRule(by.admin, { ...normal, scope: 'org' })

        const part = { id: newId(), title: SLOW_TEXT, owner: member.id }
        await insert(member, 'widgets/parts', part)
        for (const id of slow) expect(await runsOf(member, id)).toMatchObject([TOO_LONG])
        const works = { matched: true, results: [OK], error: null }
        expect(await runsOf(member, personal)).toMatchObject([works])
        expect(await runsOf(by.admin, ofOrg)).toMatchObject([works])

        // It is a failure of the rule
        const rules = await rows(member, 'core/rules')
        const states = slow.map(id => rules.find(rule => rule.id === id))
        expect(states).toMatchObject([
            { enabled: true, failed_runs: 1 },
            { enabled: false, failed_runs: 20 },
        ])

        const [first = ''] = slow
        const again = () => retry(member, first, part.id)
        expect(await newRun(member, first, again)).toMatchObject(TOO_LONG)
        const now = (await rows(member, 'core/rules')).find(({ id }) => id === first)
        expect(now?.failed_runs).toBe(2)
    })

    // The clock of the job moves in place of real slow work: that can pass the limits of the job on a busy machine, and
    // then no rule has a run before the next try
    test('of one person take no time from the organization and from another person', async () => {
        const [member, keeper] = [await clients.signIn('member'), await clients.signIn('member')]
        const shared = { trigger_ref: 'widgets:part-shared' }
        const ofSlow = { ...shared, ...MOVES_THE_CLOCK, position: 1 }
        const slow: string[] = []
        for (let made = 0; made < 3; made++) slow.push(await makeRule(member, ofSlow))
        const normal = { ...shared, conditions: when('title', 'contains', 'bolt') }
        const ofOrg = await makeRule(by.admin, { ...normal, scope: 'org' })
        // These come after the slow ones
        const ownNormal = await makeRule(member, { ...normal, position: 2 })
        const ofKeeper = await makeRule(keeper, { ...normal, position: 3 })

        const part = { id: newId(), title: 'a bolt', owner: member.id, keeper: keeper.id }
        await insert(member, 'widgets/parts', part)
        const works = { matched: true, results: [OK], error: null }
        expect(await runsOf(by.admin, ofOrg)).toMatchObject([works])
        expect(await runsOf(keeper, ofKeeper)).toMatchObject([works])
        const all = (await rows(member, 'core/rule_runs')) as Run[]
        const rules = await rows(member, 'core/rules')
        // Each of the first two used its own 500 ms, and then the time of the person was used
        for (const id of slow.slice(0, 2)) {
            expect(all.filter(({ rule }) => rule === id)).toMatchObject([TOO_LONG])
            expect(rules.find(rule => rule.id === id)).toMatchObject({ failed_runs: 1 })
        }
        // These did not run, so they did not fail
        const error =
            'Your other rules used the time for this event. Turn on fewer rules that search in long texts.'
        const noTime = { ...TOO_LONG, error }
        for (const id of [...slow.slice(2), ownNormal]) {
            expect(all.filter(({ rule }) => rule === id)).toMatchObject([noTime])
            expect(rules.find(rule => rule.id === id)).toMatchObject({ failed_runs: 0 })
        }
    })

    test('end the dry run with a text for the person', async () => {
        const member = await clients.signIn('member')
        for (let made = 0; made < 2; made++) {
            const part = { id: newId(), title: 'a bolt', owner: member.id, keeper: member.id }
            await insert(member, 'widgets/parts', part)
        }
        // No real slow work: a call has no next try
        const { trigger_config: triggerConfig, conditions } = MOVES_THE_CLOCK
        const test = { trigger: 'widgets:part-shared', triggerConfig, conditions }
        await expect(dryRun(member, test, 'widgets.automationDryRun')).rejects.toMatchObject(
            refusal('too_slow', 'This test takes too long. Use fewer conditions.')
        )
    })
})

// With real slow conditions this takes 13 s, so the clock of the job moves in their place
test('an event with slow rules of many persons goes on in new jobs, and each rule has one run', async () => {
    const members: SignedInClient[] = []
    while (members.length < 12) members.push(await clients.signIn('member'))
    // Do not remove this wait (G105): on a busy machine, the next calls stand behind the hooks of the new users
    await server.hooks.settled()
    const persons: { member: SignedInClient; ids: string[] }[] = []
    for (const member of members) {
        const ofAll = { trigger_ref: 'widgets:part-of-all' }
        const ids = [await makeRule(member, ofAll), await makeRule(member, ofAll)]
        persons.push({ member, ids })
    }
    const part = { id: newId(), title: 'a part', owner: by.owner.id, of_all: true }
    await insert(by.owner, 'widgets/parts', part)
    await settleJobs(server)
    // 12 s of rules, and a job starts no more of them after 5 s
    expect(await probe({ op: 'get', key: 'jobs of all' })).toBeGreaterThanOrEqual(3)
    const run = { record_id: part.id, matched: true, results: [OK], error: null }
    for (const { member, ids } of persons) {
        for (const id of ids) expect(await runsNow(member, id)).toMatchObject([run])
    }
})

describe('the dry run', () => {
    const trigger = 'gadgets:label-added'
    const namesOf = ({ matches }: DryRunResponse) => matches.map(({ summary }) => summary.name)

    // A test starts no rule. Those that the other tests left would run for each of the many records of these tests
    beforeAll(() => {
        withDatabase(server, database =>
            database
                .prepare("UPDATE core_rules SET enabled = 0 WHERE trigger_ref LIKE 'widgets:%'")
                .run()
        )
    })

    test('gives the matches of the caller, newest first, and writes nothing', async () => {
        const [good, bad] = [
            await addLabel(by.member, 'dry good'),
            await addLabel(by.member, 'dry bad'),
        ]
        const foreign = await addLabel(by.admin, 'dry good of the admin')
        // A rule that is on runs for the labels below, so the count of the runs is not zero
        await makeRule(by.member, ON_LABEL)
        const last = await addLabel(by.member, 'dry good too')
        const runs = async () => {
            await settleJobs(server)
            return probe({ op: 'count of records', value: [good, bad, foreign, last] })
        }
        const before = await runs()
        expect(before).toBeGreaterThan(0)
        const all = await dryRun(by.member, {
            trigger,
            conditions: when('name', 'contains', 'dry'),
        })
        expect(all.matches.map(({ id }) => id)).toEqual([last, bad, good])
        const { total, matches } = await dryRun(by.member, {
            trigger,
            conditions: when('name', 'contains', 'dry good'),
        })
        expect(total).toBe(all.total)
        // Only the fields that the trigger shows, and no dynamic one
        const summary = (name: string) => ({ name, user: by.member.id })
        expect(matches).toEqual([
            { id: last, summary: summary('dry good too') },
            { id: good, summary: summary('dry good') },
        ])
        const byTotal = { trigger, conditions: when('fields.total', 'gt', 10) }
        expect((await dryRun(by.member, byTotal)).matches).toHaveLength(total)
        expect(await runs()).toBe(before)
    })

    test('asks the functions of the trigger', async () => {
        await addLabel(by.member, 'not accepted')
        await addLabel(by.member, 'a form', 'blue')
        await addLabel(by.member, 'a form')
        const all = await dryRun(by.member, { trigger })
        expect(namesOf(all)).not.toContain('not accepted')
        expect(all.total).toBe(all.matches.length)
        const ofForm = (form: string) => dryRun(by.member, { trigger, triggerConfig: { form } })
        // `dryRunWhere` gives two, and `wantsRule` takes only the red one
        expect(await ofForm('a form')).toMatchObject({ total: 1 })
        expect(await ofForm('gone')).toEqual({ total: 0, matches: [] })
        const broken = dryRun(by.member, { trigger: 'gadgets:label-broken' })
        // Not the text of the package, which can have a value
        await expect(broken).rejects.toMatchObject(
            refusal('values_unavailable', 'The values of this event are not available.')
        )
        await expect(ofForm('broken')).rejects.toMatchObject(refusal('values_unavailable'))
        // The read itself failed, and not the values
        const { reason } = (await seenOf(ofForm('no field'))) as Row
        expect(reason).not.toBe('values_unavailable')
    })

    test('reads at most 50 records, and cuts a long text', async () => {
        // A name of a label cannot be this long
        const title = `long ${'😀'.repeat(500)}`
        const batch = Array.from({ length: 52 }, () => ({
            op: 'insert' as const,
            collection: 'widgets/parts',
            row: { id: newId(), title, owner: by.owner.id },
        }))
        await by.owner.connection.write(batch)
        const parts = { trigger: 'widgets:part-added' }
        const { total, matches } = await dryRun(by.owner, parts, 'widgets.automationDryRun')
        expect([total, matches.length]).toEqual([50, 50])
        expect(matches[0]?.summary.title).toBe(`long ${'😀'.repeat(195)}`)
    })

    // One read gives 4 MiB at most, and these are 7 MB together
    test('reads 50 long records, and leaves out one that no read can give', async () => {
        const parts = Array.from({ length: 50 }, () => ({
            id: newId(),
            title: 'story',
            owner: by.owner.id,
        }))
        await by.owner.connection.write(
            parts.map(row => ({ op: 'insert' as const, collection: 'widgets/parts', row }))
        )
        await settleJobs(server)
        // Past the server, because a write of a client has 1 MiB at most
        withDatabase(server, database =>
            database
                .prepare("UPDATE widgets_parts SET title = title || ? WHERE title = 'story'")
                .run('x'.repeat(140_000))
        )
        const request = {
            trigger: 'widgets:part-added',
            conditions: when('title', 'contains', 'story'),
        }
        const test = () => dryRun(by.owner, request, 'widgets.automationDryRun')
        const { total, matches } = await test()
        expect([total, matches.length]).toEqual([50, 50])

        const largest = parts[7]?.id ?? ''
        withDatabase(server, database =>
            database
                .prepare('UPDATE widgets_parts SET title = ? WHERE id = ?')
                .run('x'.repeat(5 * 1024 * 1024), largest)
        )
        const without = await test()
        expect(without.total).toBe(49)
        expect(without.matches.map(({ id }) => id)).not.toContain(largest)
    })

    test('hides a field that the caller cannot read, and does not match on it', async () => {
        const people = { trigger: 'gadgets:person-added' }
        const ofMember = await dryRun(by.member, people)
        const others = ofMember.matches.filter(({ id }) => id !== by.member.id)
        expect(others.length).toBeGreaterThan(2)
        expect(others.every(({ summary }) => !('email' in summary))).toBe(true)
        const byEmail = { ...people, conditions: when('email', 'contains', '@') }
        expect((await dryRun(by.member, byEmail)).matches.map(({ id }) => id)).toEqual([
            by.member.id,
        ])
        const ofAdmin = await dryRun(by.admin, byEmail)
        expect(ofAdmin.matches.length).toBeGreaterThan(2)
    })

    test('of another package reads as the caller', async () => {
        const parts = { trigger: 'widgets:part-added' }
        const inWidgets = (client: SignedInClient, values: Row = {}) =>
            dryRun(client, { ...parts, ...values }, 'widgets.automationDryRun')
        const part = (owner: SignedInClient, keeper: SignedInClient) =>
            insert(owner, 'widgets/parts', {
                id: newId(),
                title: 'nut',
                pin: '99',
                owner: owner.id,
                keeper: keeper.id,
            })
        const mine = await part(by.member, by.member)
        // The member can read it, and it is not an event of the member
        const kept = await part(by.admin, by.member)
        const foreign = await part(by.owner, by.owner)
        const byTitle = { conditions: when('title', 'equals', 'nut') }
        expect((await inWidgets(by.member, byTitle)).matches).toEqual([
            { id: mine.id, summary: { title: 'nut' } },
        ])
        expect(
            (await inWidgets(by.member, { conditions: when('pin', 'equals', '99') })).matches
        ).toEqual([])
        // For a rule of the organization, it has each record that the admin can read, and not the others
        const ofOrg = await inWidgets(by.admin, { ...byTitle, scope: 'org' })
        expect(ofOrg.matches).toEqual([{ id: kept.id, summary: { title: 'nut', pin: '99' } }])
        expect(ofOrg.matches.map(({ id }) => id)).not.toContain(foreign.id)
        // A refusal of core in the function of another package keeps its reason
        await expect(inWidgets(by.member, { trigger })).rejects.toMatchObject(
            refusal('unknown_trigger', 'This trigger is not available.', 'trigger_ref')
        )
    })

    test('of core tests a rule about new users only for the organization', async () => {
        const joined = { trigger: 'core:user-added' }
        const ofCore = (client: SignedInClient, values: Row = {}) =>
            dryRun(client, { ...joined, ...values }, 'core.automationDryRun')
        // Nobody owns a new user
        expect(await ofCore(by.admin)).toEqual({ total: 0, matches: [] })
        const { matches } = await ofCore(by.admin, { scope: 'org' })
        expect(matches.find(({ id }) => id === by.member.id)?.summary).toHaveProperty('email')
        await expect(ofCore(by.member, { scope: 'org' })).rejects.toMatchObject(
            refusal('forbidden')
        )
    })

    test('refuses a guest, a wrong request, and what a save refuses', async () => {
        await expect(dryRun(by.guest, { trigger })).rejects.toMatchObject(
            refusal('forbidden', 'A guest cannot use automation.')
        )
        const cases: [Row, Row][] = [
            [{ trigger: 5 }, refusal('bad_arguments')],
            [{ trigger, scope: 'all' }, refusal('bad_arguments')],
            [{ trigger: 'gadgets:gone' }, refusal('unknown_trigger')],
            [{ trigger: 'widgets:part-added' }, refusal('unknown_trigger')],
            [
                { trigger, triggerConfig: { form: 5 } },
                refusal('invalid_shape', undefined, 'trigger_config.form'),
            ],
            [{ trigger, conditions: null }, refusal('invalid_shape', undefined, 'conditions')],
            [
                { trigger, conditions: when('color', 'equals', 'red') },
                refusal('unknown_field', undefined, 'conditions.groups.0.conditions.0.field'),
            ],
            [{ trigger, conditions: when('name', 'gt', 5) }, refusal('invalid_operator')],
            [{ trigger, conditions: when('name', 'contains', '') }, refusal('value_required')],
        ]
        for (const [request, expected] of cases) {
            await expect(dryRun(by.member, request), JSON.stringify(request)).rejects.toMatchObject(
                expected
            )
        }
        // A save and a test refuse too much, with a text for the person
        const long = when('name', 'contains', 'x'.repeat(201))
        const condition = { field: 'name', op: 'contains', value: 'x' }
        const conditions = Array.from({ length: 101 }, () => condition)
        const many = { match: 'all', groups: [{ match: 'all', conditions }] }
        const at = 'conditions.groups.0.conditions.0.value'
        const tooLarge = [
            [long, refusal('too_large', 'Use 200 characters or fewer.', at)],
            [many, refusal('too_large', 'Use 100 conditions or fewer.', 'conditions.groups')],
        ] as const
        for (const [conditions, refused] of tooLarge) {
            await expect(dryRun(by.member, { trigger, conditions })).rejects.toMatchObject(refused)
            await expect(makeRule(by.member, { ...ON_LABEL, conditions })).rejects.toMatchObject(
                refused
            )
        }
        await expect(
            dryRun(by.member, { trigger: 'core:manual' }, 'core.automationDryRun')
        ).rejects.toMatchObject(refusal('no_record', 'This rule does not run for a record.'))
    })
})
