// Who a write of a rule action names: the entry of core's audit log, and the row of the native audit of Ferrobase.

import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const SCHEMA = `
import { and, collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
const mine = row => eq(row.owner, user.id)
const rules = { read: mine, create: () => and(), update: mine, delete: mine }
export default defineSchema({
    boxes: collection({ fields: { title: text(), owner: relation('users') }, rules }),
    items: collection({ fields: { box: text(), owner: relation('users'), title: text() }, rules }),
})
`

const SERVER = `
import { db, hooks, registries, rpc } from 'ferrobase:server'
import { auditCollection } from '@tinycld/core/server/audit'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

registries.provide('ferrobase.audit', { collection: 'items', fields: ['title'] })
auditCollection({ hooks }, 'widgets/items')

const text = { type: 'text' }
const owner = { type: 'relation', target: 'users' }
const item = { key: 'item', type: 'text' }

provideAutomation(
    'widgets',
    {
        triggers: [{ id: 'box-added', label: 'Added', collection: 'widgets/boxes', on: 'create', fields: ['title'] }],
        actions: [
            { id: 'rename', label: 'Rename', kind: 'native', params: [item] },
            { id: 'remove', label: 'Remove', kind: 'native', params: [item] },
        ],
    },
    {
        server: { db, hooks, rpc },
        schema: {
            'widgets/boxes': { fields: { title: text, owner } },
            'widgets/items': { fields: { box: text, owner, title: text } },
        },
        actions: {
            rename: {
                async run(ctx) {
                    await ctx.write(tx => tx.update('widgets/items', ctx.params.item, { title: 'by a rule' }))
                },
            },
            remove: {
                async run(ctx) {
                    await ctx.write(tx => tx.delete('widgets/items', ctx.params.item))
                },
            },
        },
    }
)

rpc.define('widgets.trail', async ({ item }, ctx) =>
    ctx.admin.db.find('audit', {
        where: { collection: { _eq: 'widgets/items' }, record: { _eq: item }, op: { _neq: 'create' } },
        limit: 10,
    })
)
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let admin: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    admin = await clients.signIn('admin')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

type Scope = 'personal' | 'org'

const rulerOf = (scope: Scope) => clients.signIn(scope === 'org' ? 'admin' : 'member')

/** Runs a rule of `scope` with this one action on a new item of `holder`, and gives what the server has about it. */
async function runOn(ruler: SignedInClient, scope: Scope, action: string, holder: SignedInClient) {
    const item = newId()
    await insert(holder, 'widgets/items', { id: item, owner: holder.id, title: 'new' })
    const rule = newId()
    await insert(ruler, 'core/rules', {
        id: rule,
        name: 'A rule',
        scope,
        owner: ruler.id,
        trigger_ref: 'widgets:box-added',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: action, params: { item } }],
    })
    await insert(ruler, 'widgets/boxes', { id: newId(), title: 'a box', owner: ruler.id })
    await settleJobs(server)
    const native = (await ruler.connection.call('widgets.trail', { item })) as unknown as Row[]
    const entries = (await rows(admin, 'core/audit_logs')).filter(
        row => row.resource_id === item && row.verb !== 'created'
    )
    const [run] = (await rows(ruler, 'core/rule_runs')).filter(row => row.rule === rule)
    const [found] = (await rows(holder, 'widgets/items')).filter(row => row.id === item)
    // The box of the next test must not start it
    await update(ruler, 'core/rules', rule, { enabled: false })
    return {
        rule,
        title: found?.title ?? null,
        results: run?.results,
        native: native.map(({ actor, actor_kind }) => ({ actor, actor_kind })),
        entries: entries.map(({ actor, via, verb, metadata }) => ({ actor, via, verb, metadata })),
    }
}

// The native row has no place for the rule. So it does not name the owner: it would look like a write by hand
const NATIVE = [{ actor: null, actor_kind: 'job' }]

const WRITES = [
    ['personal', 'widgets:rename', 'by a rule', 'updated'],
    ['org', 'widgets:rename', 'by a rule', 'updated'],
    ['personal', 'widgets:remove', null, 'deleted'],
] as const

const NAMES = 'the entry of a %s rule with %s names its owner and the rule'

test.each(WRITES)(NAMES, async (scope, action, title, verb) => {
    const ruler = await rulerOf(scope)
    const found = await runOn(ruler, scope, action, ruler)
    expect(found).toMatchObject({
        title,
        native: NATIVE,
        entries: [{ actor: ruler.id, via: 'rule', verb, metadata: { rule: found.rule } }],
    })
})

test.each([
    'personal',
    'org',
] as const)('a %s rule does not write what its owner cannot write', async scope => {
    const other = await clients.signIn('member')
    const found = await runOn(await rulerOf(scope), scope, 'widgets:rename', other)
    expect(found).toMatchObject({
        title: 'new',
        results: [{ status: 'error' }],
        native: [],
        entries: [],
    })
})
