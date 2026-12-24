// A write of server code with 5,000 records, at the default limits. All the `beforeCommit` hooks of the collection have
// 100 ms of CPU time together, and automation has the only one here. A hook that uses more ends the write with
// `hook_timeout`. So a write that commits proves that the hook used less, and a busy machine does not change that.

import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    insert,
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

const RECORDS = 5000

const SCHEMA = `
import { collection, defineSchema, eq, relation, text, user } from '@ferrobase/client/schema'
export default defineSchema({
    parts: collection({
        fields: { title: text(), owner: relation('users') },
        rules: { read: row => eq(row.owner, user.id) },
    }),
})
`

// A job has no user, so the hook also looks for the marks of the rules that wrote the records
const SERVER = `
import { db, hooks, jobs, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

provideAutomation(
    'widgets',
    {
        triggers: [{ id: 'part-added', label: 'A part', collection: 'widgets/parts', on: 'create', fields: ['title', 'owner'] }],
        actions: [{ id: 'nothing', label: 'Nothing', kind: 'native', params: [] }],
    },
    {
        server: { db, hooks, rpc },
        schema: {
            'widgets/parts': { fields: { title: { type: 'text' }, owner: { type: 'relation', target: 'users' } } },
            users: { fields: { name: { type: 'text' } } },
        },
        triggers: { 'part-added': { owners: ({ owner }) => [owner] } },
        actions: { nothing: { run() {} } },
    }
)

jobs.define('make-parts', async ({ payload: { owner, count }, db }) => {
    const record = { title: 'one of many', owner }
    let answer = 'made'
    try {
        await db.batch(Array.from({ length: count }, () => ({ create: 'widgets/parts', record })))
    } catch (error) { answer = error.message }
    await kv.set('answer:' + owner, { count, answer })
})

rpc.define('widgets.makeParts', payload => jobs.enqueue('make-parts', payload))
rpc.define('widgets.answer', owner => kv.get('answer:' + owner))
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

/** Ends when the write is there, and does not wait for the rules of its records: that is the work of 100 jobs. */
async function makeParts({ connection, id }: SignedInClient, count: number) {
    await connection.call('widgets.makeParts', { owner: id, count })
    const answerOf = () => connection.call('widgets.answer', id)
    // The first answer is the last one: a write that was refused must not look as one that is late
    await untilPasses(async () => expect(await answerOf()).toMatchObject({ count }))
    expect(await answerOf()).toEqual({ count, answer: 'made' })
}

test('commits when no rule waits for its records', async () => {
    await makeParts(await clients.signIn('member'), RECORDS)
})

test('commits when a rule waits for its records', async () => {
    const member = await clients.signIn('member')
    await insert(member, 'core/rules', {
        id: newId(),
        name: 'rule',
        scope: 'personal',
        owner: member.id,
        trigger_ref: 'widgets:part-added',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'widgets:nothing', params: {} }],
    })
    // The rule works, so the hook starts it for the records of the large write too
    await makeParts(member, 1)
    await settleJobs(server)
    expect(await rows(member, 'core/rule_runs')).toMatchObject([{ matched: true, error: null }])

    await makeParts(await clients.signIn('member'), RECORDS)
})
