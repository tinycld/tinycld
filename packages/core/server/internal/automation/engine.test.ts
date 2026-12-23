import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import type { ActionResult, RunPlan } from '@tinycld/core/server/internal/automation/runs'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// `core:notify` has no function yet, and a package cannot import core before G25 closes. So the server code of core in
// the copy of the app registers fictional packages. `gadgets` has the objects of core. `widgets` is a real package, and
// gives its own objects through a global, because the packages of an app share the globals.
const PROBE = `
import { db, hooks, jobs, kv, newId, reject, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { startRun } from '@tinycld/core/server/internal/automation/engine'

const stub = {
    id: 'stub',
    label: 'A stub',
    kind: 'native',
    params: [{ key: 'do', type: 'text' }, { key: 'token', type: 'text', secret: true }],
}

async function list(key, value) {
    await kv.set(key, [...((await kv.get(key)) ?? []), value])
}

function makeStub(address, valuesOf) {
    return async ctx => {
        const { params, signal, record, owner, rule, trigger } = ctx
        await list('seen', { params, record, owner, rule, trigger, fetched: record && trigger.collection && await ctx.db.get(trigger.collection, record.id) })
        const id = newId()
        const add = () => ctx.write({ collection: address, id }, tx => tx.create(address, { id, ...valuesOf(ctx, id) }))
        switch (params.do) {
            case 'fail': throw new Error('It failed.\\nwith a second line')
            case 'refuse': throw reject('no', 'It is refused.')
            case 'defect': return null.missing
            case 'skip': return ctx.skip('Not necessary.')
            case 'files': return ctx.files()
            case 'add': return void (await add())
            case 'foreign': return void (await ctx.db.update('core/labels', '0616C696365000000000000000', { name: 'x' }))
            case 'add and end': { await add(); for (;;) {} }
            case 'hold': {
                await kv.set('held', true)
                while ((await kv.get('released')) === null) signal.throwIfAborted()
                return
            }
            case 'wait': {
                await kv.set('held', true)
                await new Promise(() => {})
            }
        }
    }
}

const labels = {
    fields: {
        name: { type: 'text' },
        color: { type: 'text' },
        scope: { type: 'select', options: ['shared', 'personal'] },
        user: { type: 'relation', target: 'users' },
    },
}

provideAutomation(
    'gadgets',
    {
        triggers: [
            { id: 'label-added', label: 'Added', collection: 'core/labels', on: 'create', fields: ['name', 'user'], extraFields: [{ key: 'total', label: 'Total', type: 'number' }] },
            { id: 'label-changed', label: 'Changed', collection: 'core/labels', on: 'update', watch: ['name'], fields: ['name'] },
            { id: 'label-gone', label: 'Gone', collection: 'core/labels', on: 'delete', fields: ['name'] },
            { id: 'person-added', label: 'A person', collection: 'users', on: 'create', fields: ['name', 'username', 'email', 'role'] },
        ],
        actions: [stub],
    },
    {
        server: { hooks, db, rpc },
        schema: {
            'core/labels': labels,
            users: {
                fields: {
                    name: { type: 'text' },
                    username: { type: 'text', hasReadRule: true },
                    email: { type: 'text', hasReadRule: true },
                    role: { type: 'text', hasReadRule: true },
                },
            },
        },
        triggers: {
            'label-added': {
                async accepts({ name }) {
                    if (name === 'not accepted') return false
                    if (name === 'fails one time' && (await kv.set('failed', true, { ifAbsent: true }))) throw new Error('not now')
                    return true
                },
                wantsRule: ({ form }, record) => {
                    if (form === 'throws') throw new Error('no form')
                    return form === undefined || form === record.name
                },
                fields: () => [{ key: 'total', label: 'Total', type: 'number', value: '12' }],
                async onRun({ rule, record, matched, failed }) {
                    await list('ended', { rule: rule.id, record: record?.name, color: record?.color, matched, failed })
                },
            },
            'person-added': { owners: async () => (await kv.get('owners')) ?? [] },
        },
        actions: { stub: { run: makeStub('core/labels', (ctx, id) => ({ name: 'by ' + ctx.rule.name, color: 'red', scope: 'personal', user: ctx.owner.id })) } },
    }
)

globalThis.provideWidgets = server =>
    provideAutomation(
        'widgets',
        {
            triggers: [
                { id: 'part-added', label: 'A part', collection: 'widgets/parts', on: 'create', fields: ['title', 'pin'] },
                { id: 'part-gone', label: 'No part', collection: 'widgets/parts', on: 'delete', fields: ['title', 'pin'] },
            ],
            actions: [stub],
        },
        {
            server,
            schema: {
                'widgets/parts': {
                    fields: {
                        title: { type: 'text' },
                        pin: { type: 'text', hasReadRule: true },
                        owner: { type: 'relation', target: 'users' },
                    },
                },
                users: { fields: { name: { type: 'text' } } },
            },
            actions: { stub: { run: makeStub('widgets/parts', (ctx, id) => ({ title: 'by ' + ctx.rule.name, owner: ctx.owner.id })) } },
        }
    )

// After the hook of the engine, so the job is in the transaction that this one refuses
hooks.beforeCommit('core/labels', ({ changes }) => {
    if (changes.some(({ record }) => record?.name === 'refused')) throw reject('refused', 'No.')
})

jobs.define('probe-write', async ({ payload, db }) => {
    await db.transaction(async tx => {
        for (const name of payload.names) await tx.create('core/labels', { name, color: 'red', scope: 'personal', user: payload.user })
    })
})

rpc.define('core.probeEngine', async ({ op, key, value, names, user, request }, ctx) => {
    if (op === 'get') return kv.get(key)
    if (op === 'set') return kv.set(key, value)
    if (op === 'delete') return kv.delete(key)
    if (op === 'write') return jobs.enqueue('probe-write', { names, user })
    if (op === 'start') return ctx.admin.db.transaction(tx => startRun(tx, request))
    if (op === 'secret') return (await ctx.admin.db.find('core/rule_secrets')).length
})
`
const WIDGETS_SCHEMA = `
import { and, collection, defineSchema, eq, inList, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    parts: collection({
        fields: { title: text(), pin: text(), owner: relation('users') },
        rules: { read: row => eq(row.owner, user.id), create: () => and(), update: () => and(), delete: () => and() },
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
let boss: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': WIDGETS_SCHEMA, 'server/index.ts': WIDGETS_SERVER })
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const probe = (args: Record<string, unknown>) =>
    boss.connection.call('core.probeEngine', args) as Promise<unknown>
const stored = async (key: string) => ((await probe({ op: 'get', key })) ?? []) as Row[]

const NO_CONDITIONS = { match: 'all', groups: [] }
const stub = (what: string, uid = 'a', pkg = 'gadgets') => ({
    uid,
    ref: `${pkg}:stub`,
    params: { do: what },
})
const when = (field: string, op: string, value: string | number) => ({
    match: 'all',
    groups: [{ match: 'all', conditions: [{ field, op, value }] }],
})

async function makeRule(client: SignedInClient, values: Row = {}) {
    const row = {
        id: newId(),
        name: 'rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'gadgets:label-added',
        conditions: NO_CONDITIONS,
        actions: [stub('nothing')],
        ...values,
    }
    await insert(client, 'core/rules', row)
    return row.id
}

type Run = Row & {
    id: string
    results: ActionResult[]
    run_plan: RunPlan | null
    trigger_summary: Row
}

async function settle() {
    await server.hooks.settled()
    await server.jobs.idle()
}

async function runsOf(client: SignedInClient, ruleId: string) {
    await settle()
    const all = (await rows(client, 'core/rule_runs')) as Run[]
    return all.filter(({ rule }) => rule === ruleId).sort((a, b) => (a.id < b.id ? -1 : 1))
}
const ruleOf = async (client: SignedInClient, id: string) =>
    (await rows(client, 'core/rules')).find(row => row.id === id)

const label = (client: SignedInClient, name = 'a label') => ({
    id: newId(),
    name,
    color: 'red',
    scope: 'personal',
    user: client.id,
})
const addLabel = (client: SignedInClient, name?: string) =>
    insert(client, 'core/labels', label(client, name))
/** Many labels in one write, so that the engine gets them in one job. */
const addLabels = (client: SignedInClient, names: string[]) =>
    client.connection.write(
        names.map(name => ({
            op: 'insert' as const,
            collection: 'core/labels',
            row: label(client, name),
        }))
    )

async function changeUser(id: string, set: object) {
    const answer = await boss.fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(set),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

const OK = { ref: 'gadgets:stub', status: 'ok' }

describe('an event', () => {
    test('gives one run for each rule, also when it does not match', async () => {
        const member = await clients.signIn('member')
        const matching = await makeRule(member, { conditions: when('name', 'contains', 'ada') })
        const other = await makeRule(member, { conditions: when('name', 'contains', 'bob') })
        const { id } = await addLabel(member, 'Ada')
        const [run, ...more] = await runsOf(member, matching)
        expect(more).toEqual([])
        expect(run).toMatchObject({
            matched: true,
            results: [OK],
            error: null,
            run_plan: null,
            trigger_summary: { name: 'Ada', user: member.id },
            collection: 'core/labels',
            record_id: id,
            finished_at: expect.any(Number),
        })
        expect(await runsOf(member, other)).toMatchObject([
            { matched: false, results: [], run_plan: null, finished_at: expect.any(Number) },
        ])
        const ended = (await stored('ended')).filter(({ rule }) =>
            [matching, other].includes(String(rule))
        )
        // The trigger gets the full record, also a field that it does not show to rules
        const record = { record: 'Ada', color: 'red', failed: false }
        expect(ended).toEqual([
            { rule: other, matched: false, ...record },
            { rule: matching, matched: true, ...record },
        ])
    })

    test('a refused write leaves no job', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await expect(addLabel(member, 'refused')).rejects.toMatchObject({ reason: 'refused' })
        expect(await runsOf(member, id)).toEqual([])
        await addLabel(member)
        expect(await runsOf(member, id)).toHaveLength(1)
    })

    test('starts no rule that is off, of another trigger, or of another owner', async () => {
        const [member, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const ids = [
            await makeRule(member, { enabled: false }),
            await makeRule(member, { trigger_ref: 'gadgets:label-gone' }),
        ]
        const foreign = await makeRule(other)
        await addLabel(member)
        for (const id of ids) expect(await runsOf(member, id)).toEqual([])
        expect(await runsOf(other, foreign)).toEqual([])
    })

    test('the functions of the trigger can refuse it for all rules and for one', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        const ofForm = await makeRule(member, { trigger_config: { form: 'f' } })
        const broken = await makeRule(member, { trigger_config: { form: 'throws' } })
        await addLabel(member, 'not accepted')
        expect(await runsOf(member, id)).toEqual([])
        await addLabels(member, ['f', 'g'])
        expect(await runsOf(member, id)).toHaveLength(2)
        expect(await runsOf(member, ofForm)).toMatchObject([{ trigger_summary: { name: 'f' } }])
        // An error in one rule does not take the event from the others
        const error = 'The values of this event are not available.'
        expect(await runsOf(member, broken)).toMatchObject([{ error }, { error }])
    })

    test('a value that is no field of the record is for the conditions, and not for the history', async () => {
        const member = await clients.signIn('member')
        const large = await makeRule(member, { conditions: when('fields.total', 'gt', 10) })
        const small = await makeRule(member, { conditions: when('fields.total', 'lt', 10) })
        await addLabel(member)
        const [run] = await runsOf(member, large)
        expect(run?.matched).toBe(true)
        expect(Object.keys(run?.trigger_summary ?? {}).sort()).toEqual(['name', 'user'])
        expect(await runsOf(member, small)).toMatchObject([{ matched: false }])
    })

    test('an update starts a rule only when a watched field changed', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'gadgets:label-changed' })
        const row = await addLabel(member)
        await update(member, 'core/labels', row.id, { color: 'blue' })
        expect(await runsOf(member, id)).toEqual([])
        await update(member, 'core/labels', row.id, { name: 'new' })
        expect(await runsOf(member, id)).toMatchObject([{ trigger_summary: { name: 'new' } }])
    })

    test('a delete starts the rule of the owner, with the last values', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'gadgets:label-gone' })
        const row = await addLabel(member, 'last')
        await remove(member, 'core/labels', row.id)
        expect(await runsOf(member, id)).toMatchObject([
            { record_id: row.id, results: [OK], trigger_summary: { name: 'last' } },
        ])
    })
})

describe('the order', () => {
    /** The names of the rules whose action ran for the events since the call. */
    async function fired(start: () => Promise<unknown>) {
        await settle()
        await probe({ op: 'delete', key: 'seen' })
        await start()
        await settle()
        return (await stored('seen')).map(({ rule }) => (rule as Row).name)
    }

    test('rules of the organization come first, then the position, then the id', async () => {
        const [admin, member] = [await clients.signIn('admin'), await clients.signIn('member')]
        const org = (name: string, position: number, values = {}) =>
            makeRule(admin, { name, position, scope: 'org', ...values })
        await makeRule(member, { name: 'mine-2', position: 0 })
        const ids = [
            await org('org-2', 2),
            await org('org-1', 1),
            await org('org-3', 3, { id: 'ZZZZZZZZZZZZZZZZZZZZZZZZZZ'.replace(/^Z/, '7') }),
            await org('org-3-first', 3),
        ]
        await makeRule(member, { name: 'mine-3', position: 0 })
        await makeRule(member, { name: 'mine-1', position: -1 })
        expect(await fired(() => addLabel(member))).toEqual([
            'org-1',
            'org-2',
            'org-3-first',
            'org-3',
            'mine-1',
            'mine-2',
            'mine-3',
        ])

        // The stop of a rule that does not match stops nothing
        const stop = { stop_processing: true }
        await update(admin, 'core/rules', ids[1] ?? '', {
            ...stop,
            conditions: when('name', 'equals', 'x'),
        })
        await update(admin, 'core/rules', ids[0] ?? '', stop)
        expect(await fired(() => addLabel(member))).toEqual(['org-2'])
        for (const id of ids) await remove(admin, 'core/rules', id)
    })

    test('the stop of a personal rule holds back only the rules of its owner', async () => {
        const [first, second] = [await clients.signIn('member'), await clients.signIn('member')]
        const trigger_ref = 'gadgets:person-added'
        await makeRule(first, { name: 'a-1', trigger_ref, stop_processing: true })
        await makeRule(first, { name: 'a-2', trigger_ref })
        await makeRule(second, { name: 'b-1', trigger_ref })
        await probe({ op: 'set', key: 'owners', value: [first.id, second.id] })
        expect(await fired(() => server.signIn({ role: 'member' }))).toEqual(['a-1', 'b-1'])
        await probe({ op: 'delete', key: 'owners' })
    })
})

describe('the owner of a rule', () => {
    const NOT_ADMIN =
        'The author of this rule is not an admin any more. An admin must save it again.'

    test.each<[string, object]>([
        ['lost the role', { role: 'member' }],
        ['is a guest', { role: 'guest' }],
        ['is disabled', { disabled: true }],
    ])('who %s starts no rule of the organization', async (_what, set) => {
        const [admin, member] = [await clients.signIn('admin'), await clients.signIn('member')]
        const id = await makeRule(admin, { scope: 'org' })
        await changeUser(admin.id, set)
        await addLabel(member)
        expect(await runsOf(boss, id)).toMatchObject([
            { matched: false, results: [], trigger_summary: {}, error: NOT_ADMIN },
        ])
        await remove(boss, 'core/rules', id)
    })

    test('a guest starts no personal rule', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await changeUser(member.id, { role: 'guest' })
        // A guest makes no label, so a job of the server does
        await probe({ op: 'write', names: ['a'], user: member.id })
        await settle()
        await changeUser(member.id, { role: 'member' })
        expect(await runsOf(member, id)).toMatchObject([
            { results: [], error: 'The author of this rule cannot use rules any more.' },
        ])
    })

    test('is checked again before each action', async () => {
        const admin = await clients.signIn('admin')
        const id = await makeRule(admin, {
            scope: 'org',
            actions: [stub('hold'), stub('add', 'b')],
        })
        await whileHeld(admin, () => changeUser(admin.id, { role: 'member' }))
        expect(await runsOf(boss, id)).toMatchObject([
            { matched: true, results: [OK], error: NOT_ADMIN, run_plan: null },
        ])
        await remove(boss, 'core/rules', id)
    })

    test('a personal rule never runs for a trigger with no owner', async () => {
        const member = await clients.signIn('member')
        // The sign-in is an event too, and it must not find the new rules
        await settle()
        const id = await makeRule(member, { trigger_ref: 'core:user-added' })
        const org = await makeRule(boss, { scope: 'org', trigger_ref: 'core:user-added' })
        const { id: newUser } = await server.signIn({ role: 'member' })
        const [run] = await runsOf(boss, org)
        expect(run).toMatchObject({ record_id: newUser, results: [OK] })
        expect(await runsOf(member, id)).toEqual([])
        await remove(boss, 'core/rules', org)
    })
})

/** Adds a label, and calls `during` while the action `hold` of its run waits. */
async function whileHeld(client: SignedInClient, during: () => Promise<unknown>) {
    await settle()
    await probe({ op: 'delete', key: 'held' })
    await probe({ op: 'delete', key: 'released' })
    await addLabel(client)
    await vi.waitFor(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true), {
        timeout: 5_000,
    })
    await during()
    await probe({ op: 'set', key: 'released', value: true })
    await settle()
}

describe('what a rule sees', () => {
    const trigger_ref = 'gadgets:person-added'

    test('a member gets no field that the read rules hide', async () => {
        const member = await clients.signIn('member')
        // The sign-in is an event too, and it must not find the new rules
        await settle()
        await probe({ op: 'set', key: 'owners', value: [member.id] })
        const all = await makeRule(member, {
            trigger_ref,
            actions: [stub('hold'), stub('see', 'b')],
        })
        const conditions = [
            when('role', 'contains', 'member'),
            when('role', 'not_contains', 'zzz'),
            when('email', 'contains', '@'),
            when('username', 'not_contains', 'zzz'),
        ]
        const hidden: string[] = []
        for (const condition of conditions) {
            hidden.push(await makeRule(member, { trigger_ref, conditions: condition }))
        }
        const org = await makeRule(boss, { scope: 'org', trigger_ref, conditions: conditions[0] })

        await settle()
        for (const key of ['seen', 'held', 'released']) await probe({ op: 'delete', key })
        const added = await server.signIn({ role: 'member' })
        await vi.waitFor(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true), {
            timeout: 5_000,
        })
        // The run waits, so its plan is in the row that the member reads
        const planned = ((await rows(member, 'core/rule_runs')) as Run[]).find(
            ({ rule }) => rule === all
        )
        expect(planned?.run_plan?.fields?.map(({ key }) => key)).toEqual(['name'])
        await probe({ op: 'set', key: 'released', value: true })

        const { name, email } = (await rows(boss, 'users')).find(({ id }) => id === added.id) ?? {}
        expect(email).toEqual(expect.stringContaining('@'))
        const [run] = await runsOf(member, all)
        expect(run).toMatchObject({ matched: true, trigger_summary: { name } })
        expect(Object.keys(run?.trigger_summary ?? {})).toEqual(['name'])
        for (const id of hidden) {
            expect(await runsOf(member, id)).toMatchObject([{ matched: false, results: [] }])
        }
        const seen = (await stored('seen')).filter(({ rule }) => (rule as Row).id === all)
        expect(seen).toHaveLength(2)
        for (const { record, fetched } of seen) {
            expect(record).toEqual({ id: added.id, name })
            expect(fetched).not.toHaveProperty('email')
        }
        expect(JSON.stringify([planned, run, seen])).not.toContain(email)

        // A rule of the organization sees the declared fields
        expect(await runsOf(boss, org)).toMatchObject([
            { matched: true, trigger_summary: { name, email, role: 'member' } },
        ])
        await remove(boss, 'core/rules', org)
        await probe({ op: 'delete', key: 'owners' })
    })

    test('no run has a secret', async () => {
        const member = await clients.signIn('member')
        const actions = ['hold', 'fail'].map((what, index) => ({
            ...stub(what, `u${index}`),
            params: { do: what, token: 'top-secret' },
        }))
        const id = await makeRule(member, { actions })
        const seen: Run[] = []
        await whileHeld(member, async () => {
            seen.push(...((await rows(member, 'core/rule_runs')) as Run[]))
        })
        expect(seen[0]?.run_plan?.actions).toHaveLength(2)
        const runs = await runsOf(member, id)
        expect(runs[0]?.results).toHaveLength(2)
        expect(JSON.stringify([seen, runs, await stored('seen')])).not.toContain('top-secret')
    })
})

describe('a run', () => {
    test('has the result of each action: ok, an error with its text, or skipped', async () => {
        const member = await clients.signIn('member')
        const whats = ['nothing', 'fail', 'refuse', 'defect', 'skip', 'files', 'foreign']
        const id = await makeRule(member, {
            actions: [
                ...whats.map((what, index) => stub(what, `u${index}`)),
                { uid: 'n', ref: 'core:notify', params: { title: 'x' } },
            ],
        })
        await addLabel(member)
        const [run] = await runsOf(member, id)
        const ref = 'gadgets:stub'
        expect(run?.results).toEqual([
            OK,
            { ref, status: 'error', message: 'It failed.' },
            { ref, status: 'error', message: 'It is refused.' },
            { ref, status: 'error', message: 'The action failed.' },
            { ref, status: 'skipped', message: 'Not necessary.' },
            { ref, status: 'error', message: 'files is not built' },
            {
                ref,
                status: 'error',
                message: 'The record does not exist, or the author of this rule may not see it.',
            },
            {
                ref: 'core:notify',
                status: 'error',
                message: 'This server cannot run this action.',
            },
        ])
    })

    test('does what the rule said at the event', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('hold'), stub('fail', 'b')] })
        await whileHeld(member, () =>
            update(member, 'core/rules', id, { actions: [stub('hold'), stub('skip', 'b')] })
        )
        expect(await runsOf(member, id)).toMatchObject([
            { results: [OK, { status: 'error', message: 'It failed.' }] },
        ])
    })

    test('ends when the rule is turned off', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('hold'), stub('add', 'b')] })
        await whileHeld(member, () => update(member, 'core/rules', id, { enabled: false }))
        const error = 'This rule was turned off before the run ended.'
        expect(await runsOf(member, id)).toMatchObject([{ results: [OK], error, run_plan: null }])
    })

    test('goes away with its rule, and the next rule of the event goes on', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('hold'), stub('add', 'b')] })
        const next = await makeRule(member, { position: 1 })
        await whileHeld(member, () => remove(member, 'core/rules', id))
        // The step that had no run any more runs again after its delay
        await server.clock.advance(10_000)
        expect(await runsOf(member, next)).toMatchObject([{ results: [OK] }])
        const names = (await rows(member, 'core/labels')).map(({ name }) => name)
        expect(names).not.toContain('by rule')
    })

    test('has an error for an action that takes too long', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('wait'), stub('nothing', 'b')] })
        await probe({ op: 'delete', key: 'held' })
        await addLabel(member)
        await vi.waitFor(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true), {
            timeout: 5_000,
        })
        await server.clock.advance(8_000)
        expect(await runsOf(member, id)).toMatchObject([
            { results: [{ status: 'error', message: 'The action took too long.' }, OK] },
        ])
    })

    test('ends also when an action ends its job each time, and writes one time', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            name: 'loop',
            trigger_ref: 'gadgets:label-gone',
            actions: [stub('add and end'), stub('nothing', 'b')],
        })
        const row = await addLabel(member)
        await remove(member, 'core/labels', row.id)
        for (const seconds of [10, 20, 40, 80]) {
            await settle()
            await server.clock.advance(seconds * 1000)
        }
        expect(await runsOf(member, id)).toMatchObject([
            { results: [{ status: 'error', message: 'The action did not end.' }, OK] },
        ])
        const names = (await rows(member, 'core/labels')).map(({ name }) => name)
        expect(names).toEqual(['by loop'])
    })

    test('is written one time when the job runs again', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await addLabels(member, ['first', 'fails one time', 'last'])
        const names = async () =>
            (await runsOf(member, id)).map(({ trigger_summary }) => trigger_summary.name).sort()
        // The error of one change does not hold back the others
        expect(await names()).toEqual(['first', 'last'])
        await server.clock.advance(10_000)
        expect(await names()).toEqual(['fails one time', 'first', 'last'])
    })
})

describe('a rule that fails', () => {
    test('20 times in a row goes off', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('fail')] })
        await addLabels(member, Array(19).fill('a'))
        await settle()
        expect(await ruleOf(member, id)).toMatchObject({ enabled: true, failed_runs: 19 })
        await update(member, 'core/rules', id, { actions: [stub('fail'), stub('nothing', 'b')] })
        await addLabel(member)
        await settle()
        // One action did its work, so the run is no failure
        expect(await ruleOf(member, id)).toMatchObject({ enabled: true, failed_runs: 0 })

        await update(member, 'core/rules', id, { actions: [stub('fail')] })
        await addLabels(member, Array(20).fill('a'))
        await settle()
        expect(await ruleOf(member, id)).toMatchObject({ enabled: false, failed_runs: 20 })
        const { length } = await runsOf(member, id)
        await addLabel(member)
        expect(await runsOf(member, id)).toHaveLength(length)
        await update(member, 'core/rules', id, { enabled: true })
        expect(await ruleOf(member, id)).toMatchObject({ enabled: true, failed_runs: 0 })
    })

    test('a run with only skipped actions is no failure', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('fail')] })
        await addLabel(member)
        await settle()
        expect((await ruleOf(member, id))?.failed_runs).toBe(1)
        await update(member, 'core/rules', id, { actions: [stub('skip')] })
        await addLabel(member)
        await settle()
        expect((await ruleOf(member, id))?.failed_runs).toBe(0)
    })
})

describe('the chain', () => {
    test('two rules that start each other stop at depth 3', async () => {
        const member = await clients.signIn('member')
        const ping = await makeRule(member, { name: 'ping', actions: [stub('add')] })
        const pong = await makeRule(member, { name: 'pong', actions: [stub('add')] })
        await addLabel(member)
        // Two chains, one for each rule of the first event, and each one has the depths 0 to 3
        expect(await runsOf(member, ping)).toHaveLength(4)
        expect(await runsOf(member, pong)).toHaveLength(4)
        // A new label of the person starts again at depth 0
        await addLabel(member)
        expect(await runsOf(member, ping)).toHaveLength(8)
    })

    test('a rule does not start itself', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { name: 'self', actions: [stub('add')] })
        await addLabel(member)
        expect(await runsOf(member, id)).toHaveLength(1)
        expect((await rows(member, 'core/labels')).map(({ name }) => name).sort()).toEqual([
            'a label',
            'by self',
        ])
    })

    test('a job that is no rule starts the rules at depth 0', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await probe({ op: 'write', names: ['a', 'b'], user: member.id })
        expect(await runsOf(member, id)).toHaveLength(2)
    })
})

describe('startRun', () => {
    /** Starts the run and gives it at its end. */
    async function start(client: SignedInClient, ruleId: string, request = {}) {
        const values = { ruleId, record: null, depth: 0, ...request }
        const runId = await probe({ op: 'start', request: values })
        return (await runsOf(client, ruleId)).find(({ id }) => id === runId)
    }

    test('runs a rule by hand, also one that is off when the request says it', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'core:manual',
            enabled: false,
            actions: [stub('add'), stub('nothing', 'b')],
        })
        expect(await start(member, id, { evenIfOff: true })).toMatchObject({
            matched: true,
            results: [OK, OK],
            record_id: null,
            trigger_summary: {},
        })
        expect(await start(member, id)).toMatchObject({
            matched: false,
            results: [],
            error: 'This rule was turned off before the run ended.',
        })
    })

    test('runs a rule again for a record, with its values now', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { conditions: when('name', 'equals', 'good') })
        const row = await addLabel(member, 'bad')
        const record = { collection: 'core/labels', id: row.id }
        expect(await runsOf(member, id)).toMatchObject([{ matched: false }])
        await update(member, 'core/labels', row.id, { name: 'good' })
        expect(await start(member, id, { record })).toMatchObject({ matched: true, results: [OK] })

        const gone = await start(member, id, { record: { ...record, id: newId() } })
        const error = 'The record does not exist any more.'
        expect(gone).toMatchObject({ error, results: [] })
        const foreign = await addLabel(await clients.signIn('member'))
        const refused = await start(member, id, { record: { ...record, id: foreign.id } })
        expect(refused).toMatchObject({
            error: 'This rule does not run for this record.',
            results: [],
            trigger_summary: {},
        })
    })
})

// The hooks, the rows and the writes are those of `widgets`. The jobs, the marks and the runs are those of core.
describe('a feature package', () => {
    const trigger_ref = 'widgets:part-added'
    const addPart = (client: SignedInClient, owner = client.id) =>
        insert(client, 'widgets/parts', { id: newId(), title: 'bolt', pin: '1234', owner })

    test('starts its rules, with the fields that the owner may read', async () => {
        const member = await clients.signIn('member')
        const values = { trigger_ref, actions: [stub('nothing', 'a', 'widgets')] }
        const mine = await makeRule(member, values)
        const hidden = await makeRule(member, {
            ...values,
            conditions: when('pin', 'contains', '1'),
        })
        const org = await makeRule(boss, { ...values, scope: 'org' })
        await addPart(member)
        const [run] = await runsOf(member, mine)
        expect(run).toMatchObject({ results: [{ ref: 'widgets:stub', status: 'ok' }] })
        expect(run?.trigger_summary).toEqual({ title: 'bolt' })
        expect(await runsOf(member, hidden)).toMatchObject([{ matched: false }])
        // Its author cannot read the record
        expect(await runsOf(boss, org)).toMatchObject([
            { matched: true, trigger_summary: { title: 'bolt', pin: '1234' } },
        ])
        await remove(boss, 'core/rules', org)

        const other = await clients.signIn('member')
        await addPart(other)
        expect(await runsOf(member, mine)).toHaveLength(1)
    })

    test('a personal rule on a deleted record gets no field with a read rule', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'widgets:part-gone' })
        const part = await addPart(member)
        await remove(member, 'widgets/parts', part.id)
        const [run] = await runsOf(member, id)
        expect(run?.trigger_summary).toEqual({ title: 'bolt' })
    })

    test('the chain stops at depth 3', async () => {
        const member = await clients.signIn('member')
        const actions = [stub('add', 'a', 'widgets')]
        const ping = await makeRule(member, { name: 'ping', trigger_ref, actions })
        const pong = await makeRule(member, { name: 'pong', trigger_ref, actions })
        await addPart(member)
        expect(await runsOf(member, ping)).toHaveLength(4)
        expect(await runsOf(member, pong)).toHaveLength(4)
    })
})
