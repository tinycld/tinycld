// The bound of the records that rules wait for, where the person who writes does not see the number of the records: a
// cascade, and the delete of a user.

import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    MAX_EVENTS_OF_WRITE,
    tooManyRecords,
} from '@tinycld/core/server/internal/automation/limits'
import {
    insert,
    remove,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const TOO_MANY = MAX_EVENTS_OF_WRITE + 1

const SCHEMA = `
import { collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'

const isMine = row => eq(row.owner, user.id)
const orders = collection({
    fields: { title: text(), owner: relation('users') },
    rules: { read: isMine, create: isMine, delete: isMine },
})
const parts = collection({
    fields: { owner: relation('users'), parent: relation('orders', { onDelete: 'cascade' }) },
    rules: { read: isMine },
})
export default defineSchema({ orders, parts })
`

const SERVER = `
import { db, hooks, jobs, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

const part = { collection: 'widgets/parts', fields: ['owner'] }
provideAutomation(
    'widgets',
    {
        triggers: [
            { ...part, id: 'part-added', label: 'A new part', on: 'create' },
            { ...part, id: 'part-gone', label: 'A deleted part', on: 'delete' },
        ],
        actions: [{ id: 'nothing', label: 'Nothing', kind: 'native', params: [] }],
    },
    {
        server: { db, hooks, rpc },
        schema: {
            'widgets/parts': { fields: { owner: { type: 'relation', target: 'users' } } },
            users: { fields: { name: { type: 'text' } } },
        },
        actions: { nothing: { run() {} } },
    }
)

const addParts = (db, count, record) =>
    db.batch(Array.from({ length: count }, () => ({ create: 'widgets/parts', record })))

jobs.define('add-parts', async ({ payload: { key, count, record }, db }) => {
    const answer = await addParts(db, count, record).then(() => 'made', error => error.reason ?? error.message)
    await kv.set(key, answer)
})
hooks.offboard(async ({ to, options, db }) => {
    if (options.count) await addParts(db, options.count, { owner: to.id })
})

rpc.define('widgets.addParts', payload => jobs.enqueue('add-parts', payload))
rpc.define('widgets.answer', key => kv.get(key))
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

/** Server code makes the parts in one write. Gives `made`, or the reason of the refusal. */
async function addParts(
    { connection, id }: SignedInClient,
    count: number,
    parent: string | null = null
) {
    const key = newId()
    await connection.call('widgets.addParts', { key, count, record: { owner: id, parent } })
    return untilPasses(async () => {
        const answer = await connection.call('widgets.answer', key)
        expect(answer).not.toBeNull()
        return answer
    })
}

async function addOrder(member: SignedInClient) {
    const values = { id: newId(), title: 'a', owner: member.id }
    const order = await insert(member, 'widgets/orders', values)
    expect(await addParts(member, TOO_MANY, order.id)).toBe('made')
    expect(await rows(member, 'widgets/parts')).toHaveLength(TOO_MANY)
    return order.id
}

const addRule = (member: SignedInClient, trigger: string) =>
    insert(member, 'core/rules', {
        id: newId(),
        name: 'rule',
        scope: 'personal',
        owner: member.id,
        trigger_ref: `widgets:${trigger}`,
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'widgets:nothing', params: {} }],
    })

// The rule of one member counts for the records of all members, so the test with no rule is the first

test('a delete whose cascade has more records than the most commits when no rule waits', async () => {
    const member = await clients.signIn('member')
    await remove(member, 'widgets/orders', await addOrder(member))
    expect(await rows(member, 'widgets/orders')).toEqual([])
    expect(await rows(member, 'widgets/parts')).toEqual([])
})

test('it is refused when a rule of another person waits, and everything stays', async () => {
    const member = await clients.signIn('member')
    const order = await addOrder(member)
    await addRule(await clients.signIn('member'), 'part-gone')
    await expect(remove(member, 'widgets/orders', order)).rejects.toMatchObject({
        code: 'rejected',
        reason: 'too_many_records',
        message: tooManyRecords('widgets/parts', TOO_MANY, ['delete']),
    })
    expect(await rows(member, 'widgets/orders')).toHaveLength(1)
    expect(await rows(member, 'widgets/parts')).toHaveLength(TOO_MANY)
})

test('the delete of a user commits, also when its hook writes more records than the most', async () => {
    const boss = await clients.signIn('owner')
    const heir = await clients.signIn('member')
    const leaver = await server.signIn({ role: 'member' })
    await addRule(heir, 'part-added')
    // The same write of a job is refused, so the rule waits for these records
    expect(await addParts(heir, TOO_MANY)).toBe('too_many_records')

    const answer = await boss.fetch(`/api/auth/admin/users/${leaver.id}?transferTo=${heir.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ options: { count: TOO_MANY } }),
    })
    expect(answer.status, await answer.text()).toBe(200)
    expect(await rows(heir, 'widgets/parts')).toHaveLength(TOO_MANY)
    // The delete of a user runs no hook of the engine, so it also starts no rule
    await settleJobs(server)
    expect(await rows(heir, 'core/rule_runs')).toEqual([])
})
