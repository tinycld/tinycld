import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    isLoggedLimitOfTime,
    settleJobs,
    startWithJobs,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { offName, SWITCHES_APP } from '@tinycld/core/shared/internal/lib/notify/switches'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'

// A package cannot import the engine, which is internal. So the server code of core in the copy of the app registers fictional
// packages. `gadgets` has the objects of core. `widgets` is a real package, and
// gives its own objects through a global, because the packages of an app share the globals.
const PROBE = `
import { db, hooks, jobs, kv, newId, reject, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'
import { startRules, startRun } from '@tinycld/core/server/internal/automation/engine'
import { onUserChange, provideEngine } from '@tinycld/core/server/internal/automation/entries'
import { markWrite } from '@tinycld/core/server/internal/automation/on-changes'

const stub = {
    id: 'stub',
    label: 'A stub',
    kind: 'native',
    params: [
        { key: 'do', type: 'text' },
        { key: 'token', type: 'text', secret: true },
        { key: 'text', type: 'text' },
        { key: 'md', type: 'text', markdown: true },
        { key: 'to', type: 'text', recipient: true },
    ],
}

async function list(key, value) {
    await kv.set(key, [...((await kv.get(key)) ?? []), value])
}

function makeStub(address, valuesOf) {
    return async ctx => {
        const { params, signal, record, owner, rule, trigger } = ctx
        await list('seen', { params, record, owner, rule, trigger, fetched: record && trigger.collection && await ctx.db.get(trigger.collection, record.id) })
        const id = newId()
        const add = () => ctx.write(tx => tx.create(address, { id, ...valuesOf(ctx, id) }))
        switch (params.do) {
            case 'add two': return void (await ctx.write(async tx => {
                await tx.create(address, valuesOf(ctx))
                await tx.create(address, valuesOf(ctx))
            }))
            case 'add and delete': return void (await ctx.write(async tx => {
                await tx.create(address, valuesOf(ctx))
                await tx.delete(trigger.collection, record.id)
            }))
            case 'recolor': return void (await ctx.write(tx => tx.update(address, record.id, { color: 'c' + Date.now() })))
            case 'delete it': return void (await ctx.write(tx => tx.delete(trigger.collection, record.id)))
            case 'new name': return void (await ctx.write(tx => tx.update(address, record.id, { name: newId() })))
            case 'new emoji': return void (await ctx.write(tx => tx.update('users', owner.id, { avatar_emoji: newId().slice(-16) })))
            case 'rename two times': return void (await ctx.write(async tx => {
                await tx.update(address, record.id, { name: 'x' })
                await tx.update(address, record.id, { name: 'y' })
            }))
            case 'paint me': return void (await ctx.write(async tx => tx.update('users', owner.id, { avatar_color: (await tx.get('users', owner.id)).avatar_color === 'teal' ? 'pink' : 'teal' })))
            case 'my emoji': return void (await ctx.write(tx => tx.update('users', owner.id, { avatar_emoji: 'by a rule' })))
            case 'direct': return void (await ctx.db.create(address, valuesOf(ctx)))
            case 'fail': throw new Error('It failed.\\nwith a second line')
            case 'refuse': throw reject('no', 'It is refused.')
            case 'defect': return null.missing
            case 'skip': return ctx.skip('Not necessary.')
            case 'files': return list('files', { rule: rule.id, files: await ctx.files() })
            case 'row': return list('row', { rule: rule.id, row: await ctx.row() })
            case 'tell secret': throw new Error('Refused: ' + params.token + '\\nand ' + params.token)
            case 'log secret': throw new TypeError('no ' + params.token)
            case 'skip secret': return ctx.skip('Not for ' + params.token)
            case 'add': return void (await add())
            case 'foreign': return void (await ctx.write(tx => tx.update('core/labels', '0616C696365000000000000000', { name: 'x' })))
            case 'add and end': { await add(); for (;;) {} }
            case 'add and end one time': {
                await add()
                if (await kv.set('ended ' + rule.id, true, { ifAbsent: true })) for (;;) {}
                return
            }
            case 'add each': {
                await add()
                return void (await ctx.write(tx => tx.create(address, valuesOf(ctx))))
            }
            case 'hold': {
                await kv.set('held', true)
                while ((await kv.get('released')) === null) signal.throwIfAborted()
                if (params.text === 'then fail') throw new Error('It failed.')
                if (params.text === 'then add') await add()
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
        actions: [
            stub,
            {
                id: 'pick',
                label: 'Pick',
                kind: 'native',
                params: [{ key: 'label', type: 'relation', relationTarget: 'core/labels', relationMatch: { color: 'red' } }],
            },
            {
                id: 'rename-label',
                label: 'Rename',
                kind: 'record-op',
                collection: 'core/labels',
                op: { type: 'update', target: 'trigger-record', set: { name: { param: 'name' } } },
                params: [{ key: 'name', field: 'name' }],
            },
            { id: 'delete-label', label: 'Delete', kind: 'record-op', collection: 'core/labels', op: { type: 'delete', target: 'trigger-record' } },
        ],
    },
    {
        // The name of a function starts with the package of its objects
        server: { hooks, db, rpc: { define: (_name, run, options) => rpc.define('core.gadgetsDryRun', run, options) } },
        schema: {
            'core/labels': labels,
            users: {
                fields: {
                    name: { type: 'text' },
                    username: { type: 'text', hasReadRule: true },
                    email: { type: 'text', hasReadRule: true },
                    role: { type: 'text', hasReadRule: true },
                    avatar_emoji: { type: 'text', hasReadRule: true },
                },
            },
        },
        triggers: {
            'label-added': {
                async accepts({ name }) {
                    if (name === 'not accepted') return false
                    if (name === 'fails three times') {
                        await list('failures', name)
                        if ((await kv.get('failures')).length <= 3) throw new Error('not now')
                    }
                    return true
                },
                wantsRule: ({ form }, record) => {
                    if (form === 'throws') throw new Error('no form')
                    return form === undefined || form === record.name
                },
                fields: () => [{ key: 'total', label: 'Total', type: 'number', value: '12' }],
                async onRun({ rule, record, matched, failed }) {
                    await list('ended', { rule: rule.id, record: record?.name ?? null, color: record?.color ?? null, matched, failed })
                },
            },
            'person-added': { owners: async () => (await kv.get('owners')) ?? [] },
        },
        actions: {
            stub: { run: makeStub('core/labels', (ctx, id) => ({ name: 'by ' + ctx.rule.name, color: 'red', scope: 'personal', user: ctx.owner.id })) },
            pick: {
                run: ({ params }) => list('picked', params.label),
                mayUseRecord: {
                    async label(id, ctx) {
                        const { name } = await ctx.db.get('core/labels', id)
                        if (name === 'breaks') throw new Error('This label breaks.')
                        return name !== 'not for rules'
                    },
                },
            },
        },
    }
)

// The engine again, with more runs of the hook of \`users\`. A server gives no way to run a hook again
provideEngine(async (triggers, context) => {
    const { changes, user, db, commit } = context
    const run = () => startRules(triggers, context)
    if (commit === undefined) return run()
    const [{ record, old }] = changes
    const how = await kv.get('how the hook runs')
    if (how === 'later' && record.avatar_emoji === 'by a rule') return void (await kv.set('held event', { record, old, user, seq: commit.seq }))
    if (how === 'stops first') {
        const transaction = body => commit.db.transaction(async tx => {
            await body(tx)
            throw new Error('the server stops')
        })
        await startRules(triggers, { ...context, commit: { ...commit, db: { transaction } } }).catch(error => kv.set('stopped', error.message))
    }
    await run()
    if (how === 'two times') await run()
})
jobs.define('probe-held-event', async ({ db }) => {
    await kv.delete('how the hook runs')
    await onUserChange('update', { ...(await kv.get('held event')), db })
})

globalThis.provideWidgets = server =>
    provideAutomation(
        'widgets',
        {
            triggers: [
                { id: 'person-emoji', label: 'An emoji', collection: 'users', on: 'update', watch: ['avatar_emoji'], fields: ['name'] },
                { id: 'person-emoji-too', label: 'Too', collection: 'users', on: 'update', watch: ['avatar_emoji'], fields: ['name'] },
                { id: 'part-added', label: 'A part', collection: 'widgets/parts', on: 'create', fields: ['title', 'pin'] },
                { id: 'part-gone', label: 'No part', collection: 'widgets/parts', on: 'delete', fields: ['title', 'pin'] },
                { id: 'part-changed', label: 'A change', collection: 'widgets/parts', on: 'update', watch: ['title', 'pin'], fields: ['title', 'pin'] },
                { id: 'part-of-many', label: 'Many', collection: 'widgets/parts', on: 'create', fields: ['title'] },
                { id: 'part-kept', label: 'Kept', collection: 'widgets/parts', on: 'update', watch: ['title'], fields: ['title'] },
                {
                    id: 'part-linked',
                    label: 'Linked',
                    collection: 'widgets/parts',
                    on: 'create',
                    fields: [{ key: 'title', label: 'Title', markdown: true }, 'pin', 'parent', 'keeper', 'count', 'due', 'done'],
                },
            ],
            actions: [
                stub,
                {
                    id: 'make-part',
                    label: 'Make',
                    kind: 'record-op',
                    collection: 'widgets/parts',
                    op: {
                        type: 'create',
                        set: {
                            title: { param: 'title' },
                            count: { param: 'count' },
                            due: { param: 'due' },
                            done: { param: 'done' },
                            kind: { param: 'kind' },
                            owner: { context: 'owner' },
                            source: { context: 'record-id' },
                            source_of: { context: 'collection' },
                            color: 'blue',
                        },
                    },
                    params: ['title', 'count', 'due', 'done', 'kind'].map(field => ({ key: field, field })),
                },
                { id: 'number-part', label: 'Number', kind: 'record-op', collection: 'widgets/parts', op: { type: 'update', target: 'trigger-record', set: { serial: 'taken' } } },
                { id: 'delete-part', label: 'Delete', kind: 'record-op', collection: 'widgets/parts', op: { type: 'delete', target: 'trigger-record' } },
            ],
        },
        {
            server,
            schema: {
                'widgets/parts': {
                    fields: {
                        title: { type: 'text' },
                        pin: { type: 'text', hasReadRule: true },
                        owner: { type: 'relation', target: 'users' },
                        keeper: { type: 'relation', target: 'users' },
                        parent: { type: 'relation', target: 'widgets/parts' },
                        count: { type: 'number' },
                        due: { type: 'date' },
                        done: { type: 'boolean' },
                        kind: { type: 'select', options: ['small', 'large'] },
                        source: { type: 'text' },
                        source_of: { type: 'text' },
                        color: { type: 'text' },
                        serial: { type: 'text' },
                    },
                },
                users: { fields: { name: { type: 'text' }, avatar_emoji: { type: 'text', hasReadRule: true } } },
            },
            triggers: {
                'person-emoji': { owners: ({ id }) => [id] },
                'person-emoji-too': { owners: ({ id }) => [id] },
                'part-kept': {
                    async accepts({ title }) {
                        if (title === 'kept, fails one time' && (await kv.set('failed-kept', true, { ifAbsent: true }))) throw new Error('not now')
                        return true
                    },
                    ownerFields: ['keeper'],
                    owners: ({ keeper }) => [keeper],
                },
                'part-changed': {
                    async accepts({ title }) {
                        if (title === 'fails one time' && (await kv.set('failed-part', true, { ifAbsent: true }))) throw new Error('not now')
                        return true
                    },
                },
                'part-of-many': {
                    owners: async () => (await kv.get('owners')) ?? [],
                    wantsRule: () => { throw new Error('no config') },
                },
            },
            files: { 'widgets/parts': async ({ id, pin }, { ownerId }) => [{ field: 'Scan', name: (pin ?? 'hidden') + ' for ' + ownerId, fileId: id }] },
            recordLabels: {
                async 'widgets/parts'({ title }) {
                    if (title === 'holds') {
                        await kv.set('held', true)
                        while ((await kv.get('released')) === null) {}
                    }
                    return 'part ' + title
                },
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

jobs.define('probe-update',async ({ payload: { collection, id, set }, db }) => {
    await db.update(collection, id, set)
})

jobs.define('probe-again', async ({ payload: { id, user, isThere }, db }) => {
    if (isThere) await db.delete('core/labels', id)
    await db.create('core/labels', { id, name: 'again', color: 'red', scope: 'personal', user })
})

// The write of a rule follows at once, before the \`after\` hook of the first write
jobs.define('probe-overtaken', async ({ payload: { id, ruleId }, db }) => {
    await db.update('users', id, { avatar_emoji: 'of the server' })
    await db.transaction(async tx => {
        const row = await tx.update('users', id, { avatar_emoji: 'of a rule' })
        await markWrite(kv, { collection: 'users', id, version: row._version }, { ruleId, depth: 0 })
    })
})

rpc.define('core.probeEngine', async ({ op, key, value, names, user, request, collection, where, id, set }, ctx) => {
    if (op === 'find') return ctx.admin.db.find(collection, { where })
    if (op === 'update') return jobs.enqueue('probe-update', { collection, id, set })
    if (op === 'again') return jobs.enqueue('probe-again', { id, user, isThere: value })
    if (op === 'held event') return jobs.enqueue('probe-held-event', {})
    if (op === 'overtaken') return jobs.enqueue('probe-overtaken', { id, ruleId: value })
    if (op === 'get') return kv.get(key)
    if (op === 'set') return kv.set(key, value)
    if (op === 'delete') return kv.delete(key)
    if (op === 'write') return jobs.enqueue('probe-write', { names, user })
    if (op === 'start') return ctx.admin.db.transaction(tx => startRun(tx, request))
    if (op === 'forget') return ctx.admin.db.transaction(async tx => {
        for (const row of await tx.find('core/rule_secrets', { where: { rule: { _eq: id } } })) await tx.delete('core/rule_secrets', row.id)
    })
    if (op === 'secret') return (await ctx.admin.db.find('core/rule_secrets')).length
})
`
const WIDGETS_SCHEMA = `
import { and, bool, collection, date, defineSchema, enumOf, eq, inList, int, or, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    parts: collection({
        fields: {
            title: text(),
            pin: text(),
            owner: relation('users'),
            keeper: relation('users'),
            parent: relation('parts'),
            count: int({ default: 7 }),
            due: date(),
            done: bool(),
            kind: enumOf(['small', 'large']),
            source: text(),
            source_of: text(),
            color: text(),
            serial: text(),
            base: relation('parts', { onDelete: 'restrict' }),
        },
        indexes: [{ fields: ['serial'], unique: true }],
        rules: { read: row => or(eq(row.owner, user.id), eq(row.keeper, user.id)),create: () => and(), update: () => and(), delete: () => and() },
        fieldRules: { pin: { read: () => inList(user.role, ['owner', 'admin']), write: () => and() } },
    }),
})
`
const WIDGETS_SERVER = `
import { db, hooks, reject, rpc } from 'ferrobase:server'
globalThis.provideWidgets({ db, hooks, rpc })
hooks.beforeCommit('widgets/parts', ({ changes }) => {
    if (changes.some(({ record }) => record?.title === 'refused')) throw reject('refused', 'No such part.')
})
`

/**
 * Gives the check of the owner a switch, `refuse owner` in `kv`, that makes it ask for a group by a field that `users`
 * does not have. The server refuses that.
 */
function letOwnerFail(file: string) {
    const text = readFileSync(file, 'utf8')
    const group = "groupBy: ['id'],"
    if (!text.includes(group)) throw new Error(`${file} has no ${group}`)
    const withSwitch =
        "groupBy: ((await kv.get('refuse owner')) ? ['id', 'no_such_field'] : ['id']) as never,"
    writeFileSync(file, `import { kv } from 'ferrobase:server'\n${text.replace(group, withSwitch)}`)
}

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': WIDGETS_SCHEMA, 'server/index.ts': WIDGETS_SERVER })
    addPage(app)
    // The fields that the app adds to `users`: an action writes one
    for (const path of ['users.ts', 'migrations']) {
        cpSync(join(import.meta.dirname, '../../../../..', path), join(app.dir, path), {
            recursive: true,
        })
    }
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    letOwnerFail(join(app.dir, 'packages/core/server/internal/automation/owner.ts'))
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    // Beside the app, so `app.remove()` removes the log too
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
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

/** A new session of the owner: a test can move the clock of the server past the end of the old one. */
const freshBoss = async () => {
    boss = await clients.signInAgain(boss)
    return boss
}

// The stub actions add to this list, and one value of `kv` holds at most 64 KiB: over the whole file the list comes
// near that size, and then an action fails
beforeEach(async () => {
    await freshBoss()
    await probe({ op: 'delete', key: 'seen' })
})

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

/** The error of a record action that could not write has no cause. The log has it, and it can be a limit of time. */
function isLimitOfWrite(error: string) {
    const [action] = error.match(/^\S+(?= could not write)/) ?? []
    const lines = action === undefined ? [] : linesOf(logs, 'automation.action', action)
    return isLoggedLimitOfTime(lines.at(-1) ?? '')
}

/** `expected` is a part of the error that the test makes on purpose. */
const settle = (expected?: string) =>
    settleJobs(server, {
        expected: error =>
            isLimitOfWrite(error) || (expected !== undefined && error.includes(expected)),
    })

// A job that waits for its next try would work in the middle of a later test
afterEach(() => settle())

/** Each job had its first try. One that failed waits for the next one, which `settle` gives it. */
async function firstTries() {
    await server.hooks.settled()
    await server.jobs.idle()
}

/** Waits until the action `hold` or `wait` runs. */
const untilHeld = () =>
    untilPasses(async () => expect(await probe({ op: 'get', key: 'held' })).toBe(true))

async function runsOf(client: SignedInClient, ruleId: string) {
    await settle()
    const all = (await rows(client, 'core/rule_runs')) as Run[]
    return all.filter(({ rule }) => rule === ruleId).sort((a, b) => (a.id < b.id ? -1 : 1))
}
const find = async (collection: string, where: object) =>
    (await probe({ op: 'find', collection, where })) as Row[]
/** Also those that their person cannot read now. */
const storedRunsOf = async (id: string) =>
    (await find('core/rule_runs', { rule: { _eq: id } })) as Run[]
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
    const answer = await (await freshBoss()).fetch(`/api/auth/admin/users/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(set),
    })
    expect(answer.ok, await answer.text()).toBe(true)
}

/** Changes a user whose client the test needs no more. */
function changeAbsent({ id, connection }: SignedInClient, set: object) {
    // To disable a user ends the session, which is an error of an open connection
    connection.close()
    return changeUser(id, set)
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
        // The end of each run is a job of its own, and jobs have no order
        const endOf = (rule: string) => ended.filter(end => end.rule === rule)
        expect(endOf(other)).toEqual([{ rule: other, matched: false, ...record }])
        expect(endOf(matching)).toEqual([{ rule: matching, matched: true, ...record }])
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

    // A job takes 50 of them. `large-write.test.ts` has the limit of the hook
    test('of 120 records in one write has one run for each, in more than one job', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'widgets:part-added',
            conditions: when('title', 'equals', 'never'),
        })
        // Not labels: their audit log has the same limit of time, and permits only 200 records in one write
        await member.connection.write(
            Array.from({ length: 120 }, () => ({
                op: 'insert' as const,
                collection: 'widgets/parts',
                row: { id: newId(), title: 'one of many', owner: member.id },
            }))
        )
        // Also when a transaction takes more than its 1 s, and its job runs again, no change may have two runs
        const runs = await runsOf(member, id)
        expect(new Set(runs.map(run => run.record_id)).size).toBe(120)
        expect(runs).toHaveLength(120)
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
    const NOT_ACTIVE = 'The author of this rule cannot use rules any more.'

    test.each<[string, object]>([
        ['lost the role', { role: 'member' }],
        ['is a guest', { role: 'guest' }],
        ['is disabled', { disabled: true }],
    ])('who %s starts no rule of the organization', async (_what, set) => {
        const [admin, member] = [await clients.signIn('admin'), await clients.signIn('member')]
        const id = await makeRule(admin, { scope: 'org' })
        await changeAbsent(admin, set)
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
        expect(await runsOf(member, id)).toMatchObject([{ results: [], error: NOT_ACTIVE }])
    })

    test.each<[string, 'member' | 'admin', string, object, string]>([
        ['is no admin any more', 'admin', 'org', { role: 'member' }, NOT_ADMIN],
        ['is a guest', 'member', 'personal', { role: 'guest' }, NOT_ACTIVE],
        ['is disabled', 'member', 'personal', { disabled: true }, NOT_ACTIVE],
    ])('who %s between two actions starts no second one', async (_what, role, scope, set, error) => {
        const person = await clients.signIn(role)
        const id = await makeRule(person, { scope, actions: [stub('hold'), stub('add', 'b')] })
        await whileHeld(person, () => changeAbsent(person, set))
        expect(await storedRunsOf(id)).toMatchObject([
            { matched: true, results: [OK], error, run_plan: null },
        ])
        if (scope === 'org') await remove(boss, 'core/rules', id)
    })

    test('who is no admin any more goes on with a personal rule, with the rights of now', async () => {
        const admin = await clients.signIn('admin')
        const id = await makeRule(admin, { actions: [stub('hold'), stub('nothing', 'b')] })
        await whileHeld(admin, () => changeUser(admin.id, { role: 'member' }))
        expect(await storedRunsOf(id)).toMatchObject([{ results: [OK, OK], error: null }])
        expect((await stored('seen')).map(({ owner }) => owner)).toEqual([
            { id: admin.id, role: 'admin' },
            { id: admin.id, role: 'member' },
        ])
    })

    const resultsOf = async (id: string) => (await storedRunsOf(id)).map(({ results }) => results)

    // `offboard.test.ts` has the same for one who is deleted
    test.each<[string, 'member' | 'admin', string, object, string]>([
        ['is disabled', 'member', 'personal', { disabled: true }, NOT_ACTIVE],
        ['is no admin any more', 'admin', 'org', { role: 'member' }, NOT_ADMIN],
    ])('who %s during an action writes nothing with it', async (_what, role, scope, set, message) => {
        const person = await clients.signIn(role)
        const hold = stub('hold')
        const id = await makeRule(person, {
            scope,
            actions: [{ ...hold, params: { ...hold.params, text: 'then add' } }],
        })
        await whileHeld(person, () => changeAbsent(person, set))
        expect(await resultsOf(id)).toEqual([[{ ref: 'gadgets:stub', status: 'error', message }]])
        const labels = await probe({
            op: 'find',
            collection: 'core/labels',
            where: { user: { _eq: person.id } },
        })
        expect(labels).toMatchObject([{ name: 'a label' }])
        if (scope === 'org') await remove(boss, 'core/rules', id)
    })

    test('who loses the role during a record action writes nothing with it', async () => {
        const admin = await clients.signIn('admin')
        const ref = 'widgets:make-part'
        const id = await makeRule(admin, {
            scope: 'org',
            trigger_ref: 'widgets:part-linked',
            // The name of the related part takes time
            actions: [{ uid: 'a', ref, params: { title: 'made for {{parent}}' } }],
        })
        const addHeld = (client: SignedInClient) => {
            const part = newId()
            const row = { id: part, title: 'holds', owner: client.id, parent: part }
            return insert(client, 'widgets/parts', row)
        }
        await whileHeld(admin, () => changeUser(admin.id, { role: 'member' }), addHeld)
        expect(await resultsOf(id)).toEqual([[{ ref, status: 'error', message: NOT_ADMIN }]])
        expect(await rows(admin, 'widgets/parts')).toMatchObject([{ title: 'holds' }])
        await remove(boss, 'core/rules', id)
    })

    test('only a rule of the organization can have a trigger with no owner, and it runs', async () => {
        const member = await clients.signIn('member')
        // The sign-in is an event too, and it must not find the new rules
        await settle()
        await expect(makeRule(member, { trigger_ref: 'core:user-added' })).rejects.toMatchObject({
            reason: 'trigger_org_only',
        })
        const org = await makeRule(boss, { scope: 'org', trigger_ref: 'core:user-added' })
        const { id: newUser } = await server.signIn({ role: 'member' })
        const [run] = await runsOf(boss, org)
        expect(run).toMatchObject({ record_id: newUser, results: [OK] })
        await remove(boss, 'core/rules', org)
    })
})

/** Adds a label, or what `add` adds, and calls `during` while the action `hold` of its run waits. */
async function whileHeld(
    client: SignedInClient,
    during: (added: { id: string }) => Promise<unknown>,
    add: (client: SignedInClient) => Promise<{ id: string }> = addLabel,
    expected?: string
) {
    await settle()
    await probe({ op: 'delete', key: 'held' })
    await probe({ op: 'delete', key: 'released' })
    const added = await add(client)
    await untilHeld()
    await during(added)
    await probe({ op: 'set', key: 'released', value: true })
    await settle(expected)
}

describe('when the server refuses the question about the owner', () => {
    const refuse = (isRefused: boolean) =>
        probe({ op: 'set', key: 'refuse owner', value: isRefused })
    const REFUSED = 'unknown field "no_such_field"'
    const labelsOf = async ({ id }: SignedInClient) =>
        (await find('core/labels', { user: { _eq: id } })).map(({ name }) => name)

    afterEach(() => refuse(false))

    test('an event starts no action', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('add')] })
        await refuse(true)
        await addLabel(member)
        await settle(REFUSED)
        expect(await storedRunsOf(id)).toEqual([])
        expect(await stored('seen')).toEqual([])
    })

    const hold = stub('hold')
    const FAILED = { ref: 'gadgets:stub', status: 'error', message: 'The action failed.' }

    test.each([
        ['the next action does not start', [hold, stub('add', 'b')], OK],
        [
            'an action writes nothing',
            [{ ...hold, params: { ...hold.params, text: 'then add' } }],
            FAILED,
        ],
    ])('%s', async (_what, actions, result) => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions })
        await whileHeld(member, () => refuse(true), addLabel, REFUSED)
        expect(await storedRunsOf(id)).toMatchObject([{ results: [result] }])
        expect(await labelsOf(member)).toEqual(['a label'])
    })

    test('nobody takes a rule over, and the delete of a user gives none away', async () => {
        const admin = await clients.signIn('admin')
        const id = await makeRule(admin, { scope: 'org' })
        await refuse(true)
        await expect(update(boss, 'core/rules', id, { name: 'mine' })).rejects.toMatchObject({
            code: 'server_error',
        })
        const answer = await boss.fetch(`/api/auth/admin/users/${admin.id}?transferTo=${boss.id}`, {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: '{}',
        })
        expect(await answer.json()).toMatchObject({ error: { code: 'offboard_failed' } })
        await refuse(false)
        expect(await find('core/rules', { id: { _eq: id } })).toMatchObject([
            { owner: admin.id, name: 'rule', enabled: true },
        ])
        expect(await find('users', { id: { _eq: admin.id } })).toMatchObject([{ deleted: false }])
        // The admin is active, so also now the save changes the rule and not its owner
        await update(boss, 'core/rules', id, { name: 'mine' })
        expect(await find('core/rules', { id: { _eq: id } })).toMatchObject([
            { owner: admin.id, name: 'mine' },
        ])
        await remove(boss, 'core/rules', id)
    })
})

describe('a level of none for the package of the trigger', () => {
    const NO_APP = 'The author of this rule has no access to the app of this rule now.'
    const notify = { uid: 'n', ref: 'core:notify', params: { title: 'Gone: {{title}}{{name}}' } }
    const SECRET = 'only-in-the-record'

    const setLevel = (user: SignedInClient, pkg: string, access: string) =>
        insert(boss, 'core/org_pkg_access', { id: newId(), user: user.id, pkg, access })

    const addPart = (client: SignedInClient) =>
        insert(client, 'widgets/parts', {
            id: newId(),
            title: SECRET,
            pin: '1234',
            owner: client.id,
        })

    test('a personal rule does not start, and nothing has a value of the record', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'widgets:part-gone', actions: [notify] })
        const part = await addPart(member)
        await setLevel(member, 'widgets', 'none')
        await remove(member, 'widgets/parts', part.id)
        expect(await notificationsOf(member)).toEqual([])
        const runs = await runsOf(member, id)
        expect(runs).toMatchObject([
            { matched: false, results: [], trigger_summary: {}, run_plan: null, error: NO_APP },
        ])
        expect(JSON.stringify(runs)).not.toContain(SECRET)
        // Neither does it say which record of the app it was
        expect(JSON.stringify(runs)).not.toContain(part.id)
        expect(await storedRunsOf(id)).toMatchObject([{ collection: null, record_id: null }])
        expect((await ruleOf(member, id))?.failed_runs).toBe(0)
    })

    test('hides the runs from before it, and readonly and full do not', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'widgets:part-gone', actions: [notify] })
        const part = await addPart(member)
        await remove(member, 'widgets/parts', part.id)
        const before = await runsOf(member, id)
        expect(JSON.stringify(before)).toContain(SECRET)

        const level = { id: newId(), user: member.id, pkg: 'widgets' }
        await insert(boss, 'core/org_pkg_access', { ...level, access: 'readonly' })
        expect(await runsOf(member, id)).toEqual(before)
        await update(boss, 'core/org_pkg_access', level.id, { access: 'none' })
        expect(await runsOf(member, id)).toEqual([])
        expect(await storedRunsOf(id)).toHaveLength(1)
        await remove(boss, 'core/org_pkg_access', level.id)
        expect(await runsOf(member, id)).toEqual(before)
    })

    // The package of a trigger is the one that registered it, not the one of its collection
    test('of the package that registered a trigger on a collection of another one', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await setLevel(member, 'gadgets', 'none')
        await addLabel(member, SECRET)
        expect(await runsOf(member, id)).toMatchObject([
            { results: [], trigger_summary: {}, error: NO_APP },
        ])
    })

    test.each<['member' | 'admin', string, string]>([
        ['member', 'widgets', 'readonly'],
        ['member', 'gadgets', 'none'],
        ['admin', 'widgets', 'none'],
    ])('starts the rule of a %s with a row of %s: %s', async (role, pkg, access) => {
        const person = await clients.signIn(role)
        const id = await makeRule(person, { trigger_ref: 'widgets:part-gone', actions: [notify] })
        const part = await addPart(person)
        await setLevel(person, pkg, access)
        await remove(person, 'widgets/parts', part.id)
        expect(await runsOf(person, id)).toMatchObject([{ error: null }])
        expect(await notificationsOf(person)).toMatchObject([{ title: `Gone: ${SECRET}` }])
    })

    test('a level that comes between two actions starts no second one', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('hold'), stub('add', 'b')] })
        await whileHeld(member, async () => {
            await setLevel(member, 'gadgets', 'none')
        })
        expect(await storedRunsOf(id)).toMatchObject([
            { results: [OK], error: NO_APP, run_plan: null },
        ])
    })
})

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
        await untilHeld()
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
        expect(JSON.stringify([seen, runs])).not.toContain('top-secret')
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
            // The trigger has no files
            OK,
            {
                ref,
                status: 'error',
                message: 'The record does not exist, or the author of this rule may not see it.',
            },
            {
                ref: 'core:notify',
                status: 'ok',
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
        // No job fails because the rule is gone: `settle` would give its error
        await whileHeld(member, () => remove(member, 'core/rules', id))
        expect(await runsOf(member, next)).toMatchObject([{ results: [OK] }])
        const names = (await rows(member, 'core/labels')).map(({ name }) => name)
        expect(names).not.toContain('by rule')
    })

    test('has an error for an action that takes too long', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('wait'), stub('nothing', 'b')] })
        await probe({ op: 'delete', key: 'held' })
        await addLabel(member)
        await untilHeld()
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
        // It gives the job all its tries
        expect(await runsOf(member, id)).toMatchObject([
            {
                results: [
                    {
                        status: 'error',
                        message: 'The action did not end. It is not known if it was done.',
                    },
                    OK,
                ],
            },
        ])
        const names = (await rows(member, 'core/labels')).map(({ name }) => name)
        expect(names).toEqual(['by loop'])
    })

    test('is good and has one write when its first job ends after the write', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            name: 'cut',
            trigger_ref: 'gadgets:label-gone',
            actions: [stub('add and end one time')],
        })
        const row = await addLabel(member)
        await remove(member, 'core/labels', row.id)
        expect(await runsOf(member, id)).toMatchObject([{ results: [OK] }])
        const names = (await rows(member, 'core/labels')).map(({ name }) => name)
        expect(names).toEqual(['by cut'])
    })

    test('has an error for an action that writes two times', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            name: 'each',
            trigger_ref: 'gadgets:label-gone',
            actions: [stub('add each')],
        })
        const row = await addLabel(member)
        await remove(member, 'core/labels', row.id)
        expect(await runsOf(member, id)).toMatchObject([
            {
                results: [
                    { status: 'error', message: expect.stringContaining('more than one time') },
                ],
            },
        ])
        const names = (await rows(member, 'core/labels')).map(({ name }) => name)
        expect(names).toEqual(['by each'])
    })

    test('is written one time when the job runs again', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await addLabels(member, ['first', 'fails three times', 'last'])
        await settle('not now')
        const runs = (await rows(member, 'core/rule_runs')) as Run[]
        const names = runs
            .filter(({ rule }) => rule === id)
            .sort((a, b) => Number(a.fired_at) - Number(b.fired_at))
            .map(({ trigger_summary }) => trigger_summary.name)
        // The error of one change does not hold back the others. A busy machine can give them their runs in the second or
        // the third try, and only the fourth one gives the run of the change that failed
        expect(names.slice(0, 2).sort()).toEqual(['first', 'last'])
        expect(names.slice(2)).toEqual(['fails three times'])
    })
})

/** The params that the actions of the rule got. */
async function paramsOf(ruleId: string) {
    const seen = (await stored('seen')).filter(({ rule }) => (rule as Row).id === ruleId)
    return seen.map(({ params }) => params as Record<string, string>)
}

describe('the params of an action', () => {
    const withText = (values: Record<string, string>, pkg = 'gadgets') => ({
        ...stub('nothing', 'a', pkg),
        params: { do: 'nothing', ...values },
    })

    test('have the values of the record, of the fields that the rule sees', async () => {
        const member = await clients.signIn('member')
        const text =
            '{{name}}, {{ user }}, {{fields.total}}, [{{color}}], [{{gone}}], {{ no field }}'
        const to = '{{name}}'
        const id = await makeRule(member, { actions: [withText({ text, to, md: '**{{name}}**' })] })
        await addLabel(member, 'a@x.test, b@x.test ![x](y)')
        const [run] = await runsOf(member, id)
        expect(run?.results).toEqual([OK])
        // The user has no name yet, so the next field that names a record is the one
        const { name, email } =
            (await rows(member, 'users')).find(({ id }) => id === member.id) ?? {}
        expect([name, email]).toEqual(['', expect.stringContaining('@')])
        expect(await paramsOf(id)).toEqual([
            {
                do: 'nothing',
                text: `a@x.test, b@x.test ![x](y), ${email}, 12, [], [], {{ no field }}`,
                // One text: the action decides if it is one address
                to: 'a@x.test, b@x.test ![x](y)',
                md: '**a@x\\.test, b@x\\.test \\!\\[x\\]\\(y\\)**',
            },
        ])
    })

    test('have an empty text for each placeholder of a run with no record', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'core:manual',
            actions: [withText({ text: 'Hello {{name}}!' })],
        })
        await probe({ op: 'start', request: { ruleId: id, record: null, depth: 0 } })
        await settle()
        expect(await paramsOf(id)).toMatchObject([{ text: 'Hello !' }])
    })

    test('have the name of a related record only when the owner of the rule can read it', async () => {
        const [member, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const text = '[{{parent}}] {{pin}}|{{count}}|{{due}}|{{done}}'
        const id = await makeRule(member, {
            trigger_ref: 'widgets:part-linked',
            actions: [
                withText({ text, md: '{{title}} {{parent}}' }, 'widgets'),
                stub('row', 'b', 'widgets'),
            ],
        })
        const add = async (client: SignedInClient, values: Row) => {
            const part = { id: newId(), title: 'bolt', owner: client.id, ...values } as const
            await insert(client, 'widgets/parts', part)
            return part.id
        }
        const [mine, foreign] = [
            await add(member, { title: 'a_box' }),
            await add(other, { title: 'secret box' }),
        ]
        await runsOf(member, id)
        await probe({ op: 'delete', key: 'seen' })
        await probe({ op: 'delete', key: 'row' })
        const due = Date.UTC(2026, 7, 11)
        await add(member, { title: '*x*', parent: mine, count: 3, due, done: true })
        await runsOf(member, id)
        await add(member, { parent: foreign, due: due + 1500 })
        await runsOf(member, id)
        const texts = (await paramsOf(id)).filter(params => params.text !== undefined)
        expect(texts).toMatchObject([
            // The title holds markdown, and a name does not
            { text: '[part a_box] |3|2026-08-11|true', md: '*x* part a\\_box' },
            { text: '[] |7|2026-08-11T00:00:01.500Z|', md: 'bolt ' },
        ])
        const cells = (await stored('row')).map(({ row }) => row)
        expect(cells[0]).toEqual([
            { label: 'Title', type: 'text', value: '*x*' },
            { label: 'Parent', type: 'relation', value: 'part a_box' },
            { label: 'Keeper', type: 'relation', value: null },
            { label: 'Count', type: 'number', value: 3 },
            { label: 'Due', type: 'date', value: due },
            { label: 'Done', type: 'boolean', value: true },
        ])
        expect(cells[1]).toContainEqual({ label: 'Parent', type: 'relation', value: null })
        expect(JSON.stringify(await runsOf(member, id))).not.toContain('secret box')
    })

    test('have the secret, and no text of the action shows it', async () => {
        const member = await clients.signIn('member')
        const token = 'top {{name}} "secret"'
        const whats = ['nothing', 'tell secret', 'log secret', 'skip secret']
        const id = await makeRule(member, {
            actions: whats.map((what, index) => ({
                ...stub(what, `u${index}`),
                params: { do: what, token },
            })),
        })
        await addLabel(member)
        const [run] = await runsOf(member, id)
        expect((await paramsOf(id)).map(params => params.token)).toEqual(Array(4).fill(token))
        const ref = 'gadgets:stub'
        expect(run?.results).toEqual([
            OK,
            { ref, status: 'error', message: 'Refused: [secret]' },
            { ref, status: 'error', message: 'The action failed.' },
            { ref, status: 'skipped', message: 'Not for [secret]' },
        ])
    })

    test('have no secret when the rule changed or lost it', async () => {
        const member = await clients.signIn('member')
        const action = (values = {}) => ({
            ...stub('nothing', 'b'),
            params: { do: 'nothing', token: 'top-secret', ...values },
        })
        const resultWith = async (during: (id: string) => Promise<unknown>) => {
            const id = await makeRule(member, { actions: [stub('hold'), action()] })
            await whileHeld(member, () => during(id))
            const [run] = await runsOf(member, id)
            const [, params] = await paramsOf(id)
            await remove(member, 'core/rules', id)
            return { result: run?.results[1], params }
        }
        const changed = { status: 'error', message: 'This rule changed during the run.' }
        const edit = (actions: ReturnType<typeof stub>[]) => (id: string) =>
            update(member, 'core/rules', id, { actions })
        const saved = action({ text: 'new', token: '__saved__' })
        expect(await resultWith(edit([stub('hold'), saved]))).toMatchObject({ result: changed })
        expect(await resultWith(edit([stub('hold')]))).toMatchObject({ result: changed })
        const missing = {
            status: 'error',
            message: 'The signing secret of this action is missing. Enter it again.',
        }
        const forget = (id: string) => probe({ op: 'forget', id })
        expect(await resultWith(forget)).toMatchObject({ result: missing })
        // The secret is the one of now
        const newSecret = edit([stub('hold'), action({ token: 'newer' })])
        expect(await resultWith(newSecret)).toMatchObject({
            result: OK,
            params: { token: 'newer' },
        })
        // Another change of the rule does not count
        const rename = (id: string) => update(member, 'core/rules', id, { name: 'new' })
        expect(await resultWith(rename)).toMatchObject({ result: OK })
    })
})

/** The notifications of the user, the oldest one first. */
async function notificationsOf(client: SignedInClient) {
    await settle()
    const all = await rows(client, 'core/notifications')
    return all.sort((a, b) => Number(a.created_at) - Number(b.created_at))
}

describe('core:notify', () => {
    const DONE = { ref: 'core:notify', status: 'ok' }
    const notify = (params: Record<string, string>) => ({ uid: 'n', ref: 'core:notify', params })
    const ALL = { title: '{{title}}[{{pin}}]', body: '{{pin}}', url: '/a/parts?q={{pin}}' }
    const addPart = (client: SignedInClient, values: Row = {}) =>
        insert(client, 'widgets/parts', {
            id: newId(),
            title: 'bolt',
            pin: '1234',
            owner: client.id,
            ...values,
        })
    const onPart = (params: Record<string, string>, values: Row = {}) => ({
        trigger_ref: 'widgets:part-added',
        actions: [notify(params)],
        ...values,
    })

    test('gives the owner of the rule one notification with the values of the record', async () => {
        const [member, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const url = '/a/parts/{{title}}?q={{title}}#{{title}}'
        const params = { title: 'Got {{title}}', body: 'It is new.', url }
        const id = await makeRule(member, onPart(params))
        const row = await addPart(member, { title: 'a b&c' })
        expect(await runsOf(member, id)).toMatchObject([{ results: [DONE] }])
        expect(await notificationsOf(member)).toMatchObject([
            {
                type: 'automation',
                package: 'core',
                title: 'Got a b&c',
                body: 'It is new.',
                path: '/a/parts/a%20b%26c?q=a%20b%26c#a%20b%26c',
                record_collection: 'widgets/parts',
                record_id: row.id,
                is_read: false,
            },
        ])
        expect(await notificationsOf(other)).toEqual([])
    })

    test('has no value that the owner of the rule may not see', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            ...onPart(ALL),
            actions: [
                notify(ALL),
                notify({ title: '{{pin}}' }),
                notify({ ...ALL, url: '/p/{{pin}}' }),
            ].map((action, index) => ({ ...action, uid: `n${index}` })),
        })
        // Not digits, which a time or an id could have too
        const pin = 'only-for-admins'
        await addPart(member, { pin })
        const runs = await runsOf(member, id)
        expect(runs).toMatchObject([{ results: [DONE, DONE, { status: 'error' }] }])
        const seen = await notificationsOf(member)
        expect(seen).toMatchObject([
            { title: 'bolt[]', body: null, path: '/a/parts?q=' },
            { title: '(no title)', body: null, path: null },
        ])
        expect(JSON.stringify([seen, runs])).not.toContain(pin)

        // A rule of the organization sees each declared field
        const org = await makeRule(boss, onPart(ALL, { scope: 'org' }))
        await addPart(boss, { pin })
        expect(await runsOf(boss, org)).toMatchObject([{ results: [DONE] }])
        expect((await notificationsOf(boss)).at(-1)).toMatchObject({
            title: `bolt[${pin}]`,
            body: pin,
            path: `/a/parts?q=${pin}`,
        })
        await remove(boss, 'core/rules', org)
    })

    // Another person can choose the title of the record, and must not turn off the rule
    test.each([
        ['spaces', ' \n '],
        ['line ends', '\n'.repeat(1000)],
        ['a hidden character', '\u202e'],
    ])('gets a text for a title of %s', async (_what, title) => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, onPart({ title: '{{title}}', body: 'It is new.' }))
        await addPart(member, { title })
        expect(await runsOf(member, id)).toMatchObject([{ results: [DONE] }])
        expect((await ruleOf(member, id))?.failed_runs).toBe(0)
        const [seen] = await notificationsOf(member)
        expect(seen).toMatchObject({ title: '(no title)', body: 'It is new.' })
    })

    test.each<[string, Record<string, string>, string, string]>([
        ...['..', '.', 'a/b', ''].map((value): [string, Record<string, string>, string, string] => [
            `the link value '${value}'`,
            { title: 'x', url: '/p/{{title}}' },
            value,
            'The link of this notification is not a page of the app.',
        ]),
        [
            'a long link',
            { title: 'x', url: '/a/{{title}}' },
            'x'.repeat(1000),
            'The link of this notification is too long.',
        ],
    ])('skips the notification for %s', async (_what, params, title, message) => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, onPart(params))
        await addPart(member, { title })
        expect(await runsOf(member, id)).toMatchObject([
            { results: [{ ref: 'core:notify', status: 'skipped', message }] },
        ])
        expect(await notificationsOf(member)).toEqual([])
    })

    test('cuts a long title, and an empty link is no link', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, onPart({ title: '{{title}}', url: ' ' }))
        await addPart(member, { title: 'long '.repeat(100) })
        expect(await runsOf(member, id)).toMatchObject([{ results: [DONE] }])
        const [seen] = await notificationsOf(member)
        expect(seen).toMatchObject({ title: expect.stringMatching(/^long .*…$/), path: null })
        expect(String(seen?.title)).toHaveLength(200)
    })

    test('names no record for a delete or for a run with no record', async () => {
        const member = await clients.signIn('member')
        const none = { record_collection: null, record_id: null }
        const row = await addPart(member)
        const gone = await makeRule(member, {
            ...onPart({ title: '{{title}}' }),
            trigger_ref: 'widgets:part-gone',
        })
        await remove(member, 'widgets/parts', row.id)
        expect(await runsOf(member, gone)).toMatchObject([{ results: [DONE] }])
        const byHand = await makeRule(member, {
            ...onPart({ title: 'by hand' }),
            trigger_ref: 'core:manual',
        })
        await probe({ op: 'start', request: { ruleId: byHand, record: null, depth: 0 } })
        expect(await runsOf(member, byHand)).toMatchObject([{ results: [DONE] }])
        expect(await notificationsOf(member)).toMatchObject([
            { title: 'bolt', ...none },
            { title: 'by hand', ...none },
        ])
    })

    test('is done, with no notification, for a person who switched the type off', async () => {
        const member = await clients.signIn('member')
        await insert(member, 'core/user_preferences', {
            id: newId(),
            app: SWITCHES_APP,
            name: offName('automation'),
            user: member.id,
            value: false,
        })
        const id = await makeRule(member, onPart({ title: 'x' }))
        await addPart(member)
        expect(await runsOf(member, id)).toMatchObject([{ results: [DONE] }])
        expect(await notificationsOf(member)).toEqual([])
    })

    describe('in a step that runs later than the event', () => {
        const HELD = { actions: [stub('hold'), notify({ title: 'Got {{name}}' })] }

        test.each<[string, 'member' | 'admin', string, object]>([
            ['is disabled', 'member', 'personal', { disabled: true }],
            ['is a guest', 'member', 'personal', { role: 'guest' }],
            ['is no admin any more', 'admin', 'org', { role: 'member' }],
        ])('sends nothing to an owner who %s', async (_what, role, scope, set) => {
            const person = await clients.signIn(role)
            const id = await makeRule(person, { ...HELD, scope })
            await whileHeld(person, () => changeAbsent(person, set))
            expect(await storedRunsOf(id)).toMatchObject([
                { results: [OK], error: expect.stringContaining('The author of this rule') },
            ])
            expect(await find('core/notifications', { user: { _eq: person.id } })).toEqual([])
            if (scope === 'org') await remove(boss, 'core/rules', id)
        })

        const skipped = (message: string) => ({ ref: 'core:notify', status: 'skipped', message })

        // The package withdrew its notifications of the record before this step, so nothing would take this one away
        test.each<['member' | 'admin', string, string]>([
            [
                'member',
                'personal',
                'The record of this notification is gone, or the author of this rule may not see it now.',
            ],
            ['admin', 'org', 'The record of this notification is gone.'],
        ])('sends nothing to a %s with a %s rule for a record that is gone', async (role, scope, message) => {
            const person = await clients.signIn(role)
            const id = await makeRule(person, { ...HELD, scope })
            await whileHeld(person, ({ id: added }) => remove(person, 'core/labels', added))
            expect(await runsOf(person, id)).toMatchObject([{ results: [OK, skipped(message)] }])
            expect(await notificationsOf(person)).toEqual([])
            await remove(person, 'core/rules', id)
        })

        test('needs the access of the owner only for a personal rule', async () => {
            const [member, admin] = [await clients.signIn('member'), await clients.signIn('admin')]
            const actions = [stub('hold', 'a', 'widgets'), notify({ title: 'Got {{title}}' })]
            const held = onPart({}, { actions })
            const HELD_OK = { ref: 'widgets:stub', status: 'ok' }
            const personal = await makeRule(member, held)
            const org = await makeRule(admin, { ...held, scope: 'org' })
            await whileHeld(
                member,
                // Now the part is of another user, and the admin could never read it
                ({ id }) => update(member, 'widgets/parts', id, { owner: boss.id }),
                addPart
            )
            expect(await runsOf(member, personal)).toMatchObject([
                { results: [HELD_OK, { ref: 'core:notify', status: 'skipped' }] },
            ])
            expect(await notificationsOf(member)).toEqual([])
            expect(await runsOf(admin, org)).toMatchObject([{ results: [HELD_OK, DONE] }])
            expect(await notificationsOf(admin)).toMatchObject([{ title: 'Got bolt' }])
            await remove(admin, 'core/rules', org)
        })
    })
})

describe('a record that a rule names', () => {
    const NOT_USABLE = 'This action cannot use the record that the rule names.'
    const act = (ref: string, params: { label: string }) => ({ uid: 'a', ref, params })

    async function resultOf(client: SignedInClient, action: ReturnType<typeof act>) {
        const { id: usable } = await addLabel(client)
        // The labels from before are events too, and they must not find the new rule
        await settle()
        const id = await makeRule(client, {
            actions: [{ ...action, params: { label: usable as string } }],
        })
        // A save refuses the records of these tests. A job writes with no user, so the run is the one that asks
        await probe({ op: 'update', collection: 'core/rules', id, set: { actions: [action] } })
        await settle()
        await addLabel(client)
        const [run, ...more] = await runsOf(client, id)
        expect(more).toEqual([])
        await remove(client, 'core/rules', id)
        return run?.results[0]
    }

    test('has one text for each reason why the rule may not use it', async () => {
        const [member, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const blue = { ...label(member), color: 'blue' }
        await insert(member, 'core/labels', blue)
        const ids = {
            unknown: '0616C696365000000000000000',
            'no id': 'x',
            template: '{{name}}',
            'of another member': (await addLabel(other)).id,
            'no match': blue.id,
            'mayUseRecord says no': (await addLabel(member, 'not for rules')).id,
            'mayUseRecord fails': (await addLabel(member, 'breaks')).id,
        }
        const ref = 'gadgets:pick'
        for (const [reason, id] of Object.entries(ids)) {
            const result = await resultOf(member, act(ref, { label: id }))
            expect(result, reason).toEqual({ ref, status: 'error', message: NOT_USABLE })
        }
        const good = await addLabel(member)
        expect(await resultOf(member, act(ref, { label: good.id }))).toEqual({ ref, status: 'ok' })
        expect(await stored('picked')).toEqual([good.id])
    })

    test('`core:apply-label` gives the record a label, as the owner of the rule', async () => {
        const [member, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const ref = 'core:apply-label'
        const [mine, foreign] = [await addLabel(member), await addLabel(other)]
        const refused = { ref, status: 'error', message: NOT_USABLE }
        const unknown = '0616C696365000000000000000'
        expect(await resultOf(member, act(ref, { label: foreign.id }))).toEqual(refused)
        expect(await resultOf(member, act(ref, { label: unknown }))).toEqual(refused)
        expect(await rows(member, 'core/label_assignments')).toEqual([])

        const id = await makeRule(member, { actions: [act(ref, { label: mine.id })] })
        const row = await addLabel(member)
        expect(await runsOf(member, id)).toMatchObject([{ results: [{ ref, status: 'ok' }] }])
        expect(await rows(member, 'core/label_assignments')).toMatchObject([
            { label: mine.id, record_id: row.id, collection: 'core/labels', user: member.id },
        ])
        const again = { ruleId: id, record: { collection: 'core/labels', id: row.id }, depth: 0 }
        const second = await probe({ op: 'start', request: again })
        const run = (await runsOf(member, id)).find(found => found.id === second)
        expect(run?.results).toEqual([
            { ref, status: 'skipped', message: 'There is such a record already.' },
        ])
        expect(await rows(member, 'core/label_assignments')).toHaveLength(1)
        // The record has the label, as the rule wants it. So the run does not help to turn the rule off
        expect((await ruleOf(member, id))?.failed_runs).toBe(0)
    })
})

describe('an action on the record of the trigger', () => {
    const rename = (name: string, uid = 'a') => ({
        uid,
        ref: 'gadgets:rename-label',
        params: { name },
    })
    const remover = { uid: 'd', ref: 'gadgets:delete-label', params: {} }

    test('updates and deletes it, and does not start its own rule', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'gadgets:label-changed',
            actions: [rename('{{name}}!')],
        })
        const row = await addLabel(member)
        await update(member, 'core/labels', row.id, { name: 'new' })
        expect(await runsOf(member, id)).toHaveLength(1)
        expect(await rows(member, 'core/labels')).toMatchObject([{ id: row.id, name: 'new!' }])
        await remove(member, 'core/rules', id)

        await makeRule(member, { actions: [remover] })
        await addLabel(member)
        await settle()
        expect(await rows(member, 'core/labels')).toHaveLength(1)
    })

    test('ends with an error when the record is gone, or when there is none', async () => {
        const member = await clients.signIn('member')
        const actions = [rename('x'), remover]
        const gone = await makeRule(member, { trigger_ref: 'gadgets:label-gone', actions })
        const row = await addLabel(member)
        await remove(member, 'core/labels', row.id)
        const message = 'The record does not exist, or the author of this rule may not see it.'
        const [run] = await runsOf(member, gone)
        expect(run?.results).toMatchObject([{ message }, { message }])

        const byHand = await makeRule(member, { trigger_ref: 'core:manual', actions })
        await probe({ op: 'start', request: { ruleId: byHand, record: null, depth: 0 } })
        const none = {
            status: 'error',
            message: 'This action needs a record, and this run has none.',
        }
        expect((await runsOf(member, byHand))[0]?.results).toMatchObject([none, none])

        const other = await makeRule(member, { trigger_ref: 'widgets:part-added', actions })
        const part = { id: newId(), title: 'bolt', owner: member.id }
        await insert(member, 'widgets/parts', part)
        const wrong = {
            status: 'error',
            message: 'This action is not for the records of this trigger.',
        }
        expect((await runsOf(member, other))[0]?.results).toMatchObject([wrong, wrong])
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

    test('tells its owner each time that it goes off', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { name: 'Sorter', actions: [stub('fail')] })
        await addLabels(member, Array(20).fill('only in the record'))
        const told = {
            type: 'automation_disabled',
            title: 'A rule was turned off',
            body: '“Sorter” failed 20 times in a row and is now off. To turn it on again, go to Settings, Rules.',
            path: `/a/settings/rules?rule=${id}`,
        }
        expect(await notificationsOf(member)).toMatchObject([told])
        await update(member, 'core/rules', id, { enabled: true })
        await addLabels(member, Array(20).fill('a'))
        expect(await notificationsOf(member)).toMatchObject([told, told])
        // No text of an error, and no value of a record
        expect(JSON.stringify(await notificationsOf(member))).not.toMatch(/It failed|only in the/)
    })

    test('tells the administrators when the owner of a rule of the organization lost the role', async () => {
        const [admin, other] = [await clients.signIn('admin'), await clients.signIn('admin')]
        const id = await makeRule(admin, { scope: 'org', actions: [stub('fail')] })
        await addLabels(admin, Array(19).fill('a'))
        await settle()
        const holds = { uid: 'a', ref: 'gadgets:stub', params: { do: 'hold', text: 'then fail' } }
        await update(admin, 'core/rules', id, { actions: [holds] })
        await whileHeld(admin, () => changeUser(admin.id, { role: 'member' }))
        const told = { type: 'automation_disabled' }
        expect(await notificationsOf(other)).toMatchObject([told])
        expect(
            await probe({
                op: 'find',
                collection: 'core/notifications',
                where: { user: { _eq: admin.id } },
            })
        ).toEqual([])
        await remove(boss, 'core/rules', id)
    })

    test('a run with only skipped actions leaves the count', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('fail')] })
        await addLabel(member)
        await settle()
        expect((await ruleOf(member, id))?.failed_runs).toBe(1)
        await update(member, 'core/rules', id, { actions: [stub('skip')] })
        await addLabel(member)
        await settle()
        expect((await ruleOf(member, id))?.failed_runs).toBe(1)
    })

    test('counts each of the runs that end at the same time', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('fail')] })
        // One job for each write, so the runs do not wait for one another
        const writes = await Promise.allSettled(Array.from({ length: 6 }, () => addLabel(member)))
        expect(writes).toMatchObject(Array(6).fill({ status: 'fulfilled' }))
        expect(await runsOf(member, id)).toHaveLength(6)
        expect((await ruleOf(member, id))?.failed_runs).toBe(6)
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

    test('counts each record of one write, and the action names none of them', async () => {
        const member = await clients.signIn('member')
        const self = await makeRule(member, { name: 'self', actions: [stub('add two')] })
        await addLabel(member)
        expect(await runsOf(member, self)).toHaveLength(1)
        expect(await rows(member, 'core/labels')).toHaveLength(3)
        await remove(member, 'core/rules', self)

        const added = await makeRule(member, { actions: [stub('add and delete')] })
        const gone = await makeRule(member, {
            trigger_ref: 'gadgets:label-gone',
            actions: [stub('add')],
        })
        await addLabel(member)
        // The person, then twice each: 0 added, 1 gone, 2 added, 3 gone
        expect(await runsOf(member, added)).toHaveLength(2)
        expect(await runsOf(member, gone)).toHaveLength(2)
    })

    test('a record that one action writes two times is one write of the rule', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'gadgets:label-changed',
            actions: [stub('rename two times')],
        })
        const row = await addLabel(member)
        await update(member, 'core/labels', row.id, { name: 'new' })
        expect(await runsOf(member, id)).toHaveLength(1)
    })

    test('an action cannot write outside of `write`', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('direct')] })
        await addLabel(member)
        expect(await runsOf(member, id)).toMatchObject([
            { results: [{ status: 'error', message: 'The action failed.' }] },
        ])
        expect(await rows(member, 'core/labels')).toHaveLength(1)
    })

    const rename = (id: string, name: string) =>
        probe({ op: 'update', collection: 'core/labels', id, set: { name } })

    test('a write of a rule that starts nothing hides no later event', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'gadgets:label-changed',
            actions: [stub('recolor')],
        })
        const row = await addLabel(member)
        for (const [index, name] of ['b', 'c', 'd'].entries()) {
            await rename(row.id, name)
            expect(await runsOf(member, id)).toHaveLength(index + 1)
        }
    })

    test('a person who writes at once after a rule starts a new chain', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'gadgets:label-changed',
            actions: [stub('rename two times')],
        })
        const row = await addLabel(member)
        await update(member, 'core/labels', row.id, { name: 'b' })
        expect(await runsOf(member, id)).toHaveLength(1)
        await update(member, 'core/labels', row.id, { name: 'c' })
        expect(await runsOf(member, id)).toHaveLength(2)
        await rename(row.id, 'd')
        expect(await runsOf(member, id)).toHaveLength(3)
    })

    test.each(['paint me', 'my emoji'])('of `users` is the same: %s', async what => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'widgets:person-emoji',
            actions: [stub(what)],
        })
        for (const [index, avatar_emoji] of ['b', 'c'].entries()) {
            await probe({ op: 'update', collection: 'users', id: member.id, set: { avatar_emoji } })
            expect(await runsOf(member, id)).toMatchObject(Array(index + 1).fill({ results: [OK] }))
        }
    })

    test('a record that is made again after a rule deleted it is a new event', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('delete it')] })
        const row = await addLabel(member)
        expect(await runsOf(member, id)).toHaveLength(1)
        await probe({ op: 'again', id: row.id, user: member.id, value: false })
        expect(await runsOf(member, id)).toHaveLength(2)
        expect(await rows(member, 'core/labels')).toEqual([])
    })

    test('a record that a rule made, and that is made again, is a new event', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { actions: [stub('add')] })
        await addLabel(member)
        expect(await runsOf(member, id)).toHaveLength(1)
        const made = (await rows(member, 'core/labels')).find(({ name }) => name === 'by rule')
        await probe({ op: 'again', id: made?.id, user: member.id, value: true })
        expect(await runsOf(member, id)).toHaveLength(2)
    })

    test('a write of a rule does not take the earlier write of the same user', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'widgets:person-emoji' })
        for (const count of [1, 2, 3]) {
            await probe({ op: 'overtaken', id: member.id, value: id })
            await settle()
            // The rule does not start itself, so only the write of the server gives a run
            expect(await runsOf(member, id)).toHaveLength(count)
        }
    })

    test.each([
        ['gadgets:label-changed', 'new name'],
        ['widgets:person-emoji', 'new emoji'],
    ])('two rules that write the same record stop at depth 3: %s', async (trigger_ref, what) => {
        const member = await clients.signIn('member')
        const values = { trigger_ref, actions: [stub(what)] }
        const ids = [await makeRule(member, values), await makeRule(member, values)]
        const row = await addLabel(member)
        if (trigger_ref === 'gadgets:label-changed') {
            await update(member, 'core/labels', row.id, { name: 'new' })
        } else {
            const set = { avatar_emoji: 'new' }
            await probe({ op: 'update', collection: 'users', id: member.id, set })
        }
        for (const id of ids) expect(await runsOf(member, id)).toHaveLength(4)
    })

    test('a job that is no rule starts the rules at depth 0', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member)
        await probe({ op: 'write', names: ['a', 'b'], user: member.id })
        expect(await runsOf(member, id)).toHaveLength(2)
    })
})

describe('the hook of `users` that runs again', () => {
    const runsAs = (how: string) => probe({ op: 'set', key: 'how the hook runs', value: how })
    const setEmoji = (id: string, avatar_emoji: string) =>
        probe({ op: 'update', collection: 'users', id, set: { avatar_emoji } })

    afterEach(async () => {
        for (const key of ['how the hook runs', 'stopped', 'held event']) {
            await probe({ op: 'delete', key })
        }
    })

    /** One rule for each of the two triggers of the change. */
    async function twoRules() {
        const member = await clients.signIn('member')
        const ids: string[] = []
        for (const id of ['person-emoji', 'person-emoji-too']) {
            ids.push(await makeRule(member, { trigger_ref: `widgets:${id}` }))
        }
        const counts = async () => {
            await settle()
            return Promise.all(ids.map(async id => (await runsOf(member, id)).length))
        }
        return { member, counts }
    }

    test('starts each rule one time for each change', async () => {
        const { member, counts } = await twoRules()
        await runsAs('two times')
        await setEmoji(member.id, 'b')
        expect(await counts()).toEqual([1, 1])
        const writes = await Promise.allSettled(['c', 'd'].map(emoji => setEmoji(member.id, emoji)))
        expect(writes).toMatchObject(Array(2).fill({ status: 'fulfilled' }))
        expect(await counts()).toEqual([3, 3])
    })

    test('starts each rule one time after a stop in its work', async () => {
        const { member, counts } = await twoRules()
        await runsAs('stops first')
        await setEmoji(member.id, 'b')
        expect(await counts()).toEqual([1, 1])
        expect(await probe({ op: 'get', key: 'stopped' })).toBe('the server stops')
    })

    test('finds the mark of the rule an hour later', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref: 'widgets:person-emoji',
            actions: [stub('my emoji')],
        })
        await runsAs('later')
        await setEmoji(member.id, 'b')
        await settle()
        expect(await runsOf(member, id)).toMatchObject([{ results: [OK] }])
        // The write of the action started one more hook
        const held = await probe({ op: 'get', key: 'held event' })
        expect(held).toMatchObject({ record: { avatar_emoji: 'by a rule' } })
        await server.clock.advance(60 * 60 * 1000)
        await probe({ op: 'held event' })
        await settle()
        // A rule does not start itself
        expect(await runsOf(member, id)).toHaveLength(1)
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

        // One text, so that no run tells a member that a foreign record exists
        const foreign = await addLabel(await clients.signIn('member'))
        for (const other of [newId(), foreign.id]) {
            const refused = await start(member, id, { record: { ...record, id: other } })
            expect(refused).toMatchObject({
                error: 'The record is gone, or this rule does not run for it.',
                results: [],
                trigger_summary: {},
            })
        }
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

    const makePart = (params: Record<string, string>, uid = 'a') => ({
        uid,
        ref: 'widgets:make-part',
        params,
    })
    const resultsOf = async (client: SignedInClient, rule: string) =>
        (await runsOf(client, rule)).map(({ results }) => results)
    const partsOf = async (client: SignedInClient, source: string) =>
        (await rows(client, 'widgets/parts')).filter(part => part.source === source)

    test('a record action writes the values in the type of each field', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref,
            actions: [
                makePart({
                    title: 'of {{title}}',
                    count: '3',
                    due: '2026-08-11',
                    done: 'true',
                    kind: 'large',
                }),
                makePart({ title: '' }, 'b'),
                makePart({ count: 'x{{title}}' }, 'c'),
                makePart({ due: '{{title}}' }, 'd'),
                makePart({ done: '{{title}}' }, 'e'),
                makePart({ kind: '{{title}}' }, 'f'),
                makePart({ count: '1.5{{gone}}' }, 'g'),
            ],
        })
        const { id: source } = await addPart(member)
        const [run] = await runsOf(member, id)
        const ref = 'widgets:make-part'
        // A value of the record is in the text, so the action is skipped. `{{gone}}` names no field
        const skipped = (message: string) => ({ ref, status: 'skipped', message })
        expect(run?.results).toEqual([
            { ref, status: 'ok' },
            { ref, status: 'ok' },
            skipped('The value of "Count" is no number.'),
            skipped('The value of "Due" is no date.'),
            skipped('The value of "Done" is neither true nor false.'),
            skipped('The value of "Kind" is not in the list.'),
            { ref, status: 'error', message: 'The record does not accept these values.' },
        ])
        const made = await partsOf(member, source)
        const shared = { owner: member.id, source_of: 'widgets/parts', color: 'blue' }
        expect(made).toHaveLength(2)
        expect(made).toContainEqual(
            expect.objectContaining({
                ...shared,
                title: 'of bolt',
                count: 3,
                due: Date.UTC(2026, 7, 11),
                done: true,
                kind: 'large',
            })
        )
        // A value that the rule does not give leaves the default of the field
        expect(made).toContainEqual(
            expect.objectContaining({ ...shared, title: '', count: 7, due: null })
        )
    })

    test('the record of the package and the result of core are one transaction', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, {
            trigger_ref,
            actions: [makePart({ title: 'refused' }), makePart({ title: 'good' }, 'b')],
        })
        const { id: source } = await addPart(member)
        const [run] = await runsOf(member, id)
        const ref = 'widgets:make-part'
        // The hook runs after the result was written, so the refusal takes back the result too
        expect(run?.results).toEqual([
            { ref, status: 'error', message: 'No such part.' },
            { ref, status: 'ok' },
        ])
        expect(run?.finished_at).toEqual(expect.any(Number))
        expect(await partsOf(member, source)).toMatchObject([{ title: 'good' }])
    })

    test('an update that meets a unique index is an error', async () => {
        const member = await clients.signIn('member')
        const first = { id: newId(), title: 'first', owner: member.id, serial: 'taken' }
        await insert(member, 'widgets/parts', first)
        await settle()
        const ref = 'widgets:number-part'
        const id = await makeRule(member, { trigger_ref, actions: [{ uid: 'a', ref, params: {} }] })
        await addPart(member)
        const message = 'There is such a record already.'
        expect(await resultsOf(member, id)).toEqual([[{ ref, status: 'error', message }]])
        expect((await ruleOf(member, id))?.failed_runs).toBe(1)
    })

    test('a delete that a relation stops is an error with its own text', async () => {
        const member = await clients.signIn('member')
        const trigger_ref = 'widgets:part-changed'
        const ref = 'widgets:delete-part'
        const native = stub('delete it', 'b', 'widgets')
        const actions = [{ uid: 'a', ref, params: {} }, native]
        const { id: base } = await addPart(member)
        const user = { id: newId(), title: 'on top', owner: member.id, base }
        await insert(member, 'widgets/parts', user)
        const id = await makeRule(member, { trigger_ref, actions })
        await update(member, 'widgets/parts', base, { title: 'new' })
        const message = 'Another record uses this record, so it cannot be deleted.'
        expect(await resultsOf(member, id)).toEqual([
            [
                { ref, status: 'error', message },
                { ref: native.ref, status: 'error', message },
            ],
        ])
        expect((await rows(member, 'widgets/parts')).map(part => part.id)).toContain(base)
    })

    describe('the files that an action gets', () => {
        const files = stub('files', 'b', 'widgets')
        const filesOf = async (rule: string) =>
            (await stored('files')).filter(found => found.rule === rule).map(({ files }) => files)

        beforeEach(async () => {
            await probe({ op: 'delete', key: 'files' })
        })

        test('are of the record as the owner of the rule sees it', async () => {
            const member = await clients.signIn('member')
            const personal = await makeRule(member, { trigger_ref, actions: [files] })
            const org = await makeRule(boss, { trigger_ref, scope: 'org', actions: [files] })
            const { id } = await addPart(member)
            await settle()
            const scan = (name: string) => [{ field: 'Scan', name, fileId: id }]
            // A member may not read the pin
            expect(await filesOf(personal)).toEqual([scan(`hidden for ${member.id}`)])
            expect(await filesOf(org)).toEqual([scan('1234 for null')])
            await remove(boss, 'core/rules', org)
        })

        type Change = (member: SignedInClient, part: string) => Promise<unknown>
        test.each<[string, number, Change]>([
            // Without it, a run that gets no files after a wait would pass the other two
            ['stays as it is', 1, async () => {}],
            [
                'goes to another person',
                0,
                (member, part) => update(member, 'widgets/parts', part, { owner: boss.id }),
            ],
            ['is deleted', 0, (member, part) => remove(member, 'widgets/parts', part)],
        ])('when the record %s before the action: %i', async (_what, count, change) => {
            const member = await clients.signIn('member')
            const actions = [stub('hold', 'a', 'widgets'), files]
            const personal = await makeRule(member, { trigger_ref, actions })
            await whileHeld(member, ({ id }) => change(member, id), addPart)
            const found = await filesOf(personal)
            expect(found).toHaveLength(1)
            expect(found[0]).toHaveLength(count)
        })
    })

    test('a personal rule on a deleted record gets no field with a read rule', async () => {
        const member = await clients.signIn('member')
        const id = await makeRule(member, { trigger_ref: 'widgets:part-gone' })
        const part = await addPart(member)
        await remove(member, 'widgets/parts', part.id)
        const [run] = await runsOf(member, id)
        expect(run?.trigger_summary).toEqual({ title: 'bolt' })
    })

    test('a new owner gets no event from before', async () => {
        const [first, second] = [await clients.signIn('member'), await clients.signIn('member')]
        const id = await makeRule(second, { trigger_ref: 'widgets:part-changed' })
        const part = await addPart(first)
        // The dispatch fails, and runs again when the part has its new owner
        await update(first, 'widgets/parts', part.id, { title: 'fails one time' })
        await firstTries()
        await update(first, 'widgets/parts', part.id, { owner: second.id })
        await settle('not now')
        expect(await runsOf(second, id)).toEqual([])
        await update(second, 'widgets/parts', part.id, { title: 'new' })
        expect(await runsOf(second, id)).toMatchObject([{ trigger_summary: { title: 'new' } }])
    })

    test('a new owner that a function of the package finds gets no event from before', async () => {
        const [first, second] = [await clients.signIn('member'), await clients.signIn('member')]
        const id = await makeRule(second, { trigger_ref: 'widgets:part-kept' })
        const part = { id: newId(), title: 'bolt', owner: first.id, keeper: first.id }
        await insert(first, 'widgets/parts', part)
        await update(first, 'widgets/parts', part.id, { title: 'kept, fails one time' })
        await firstTries()
        await update(first, 'widgets/parts', part.id, { keeper: second.id })
        await settle('not now')
        expect(await runsOf(second, id)).toEqual([])
        await update(first, 'widgets/parts', part.id, { title: 'new' })
        expect(await runsOf(second, id)).toMatchObject([{ trigger_summary: { title: 'new' } }])
    })

    test('no run tells a member that a hidden field changed', async () => {
        const member = await clients.signIn('member')
        const values = { trigger_ref: 'widgets:part-changed' }
        const id = await makeRule(member, values)
        const org = await makeRule(boss, { ...values, scope: 'org' })
        const part = await addPart(member)
        // Its write rule lets the member write the field, and not read it
        await update(member, 'widgets/parts', part.id, { pin: '5678' })
        expect(await runsOf(boss, org)).toHaveLength(1)
        expect(await runsOf(member, id)).toEqual([])
        await remove(boss, 'core/rules', org)
        await update(member, 'widgets/parts', part.id, { title: 'new' })
        expect(await runsOf(member, id)).toHaveLength(1)
    })

    test('no run tells a member of a record that the member cannot read', async () => {
        const [member, other] = [await clients.signIn('member'), await clients.signIn('member')]
        const id = await makeRule(member, { trigger_ref: 'widgets:part-of-many' })
        await probe({ op: 'set', key: 'owners', value: [member.id] })
        await addPart(other)
        expect(await runsOf(member, id)).toEqual([])
        const mine = await addPart(member)
        expect(await runsOf(member, id)).toMatchObject([{ record_id: mine.id }])
        await probe({ op: 'delete', key: 'owners' })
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
