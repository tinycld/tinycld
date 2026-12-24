// A write of server code with the most records that rules can wait for, at the default limits. All the `beforeCommit`
// hooks of the collection have 100 ms of CPU time together, and automation has the only one here. A hook that uses more
// ends the write with `hook_timeout`. So a write that commits proves that the hook used less, and a busy machine does not
// change that.

import { newId } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    MAX_EVENTS_OF_WRITE,
    tooManyRecords,
} from '@tinycld/core/server/internal/automation/limits'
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
    let reason = null
    try {
        await db.batch(Array.from({ length: count }, () => ({ create: 'widgets/parts', record })))
    } catch (error) {
        answer = error.message
        reason = error.reason ?? error.code
    }
    await kv.set('answer:' + owner, { count, answer, reason })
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

/** Ends when the write has its answer, and does not wait for the rules of its records. */
async function makeParts({ connection, id }: SignedInClient, count: number) {
    await connection.call('widgets.makeParts', { owner: id, count })
    const answerOf = () => connection.call('widgets.answer', id)
    // The first answer is the last one: a write that was refused must not look as one that is late
    await untilPasses(async () => expect(await answerOf()).toMatchObject({ count }))
    return answerOf()
}
const made = (count: number) => ({ count, answer: 'made', reason: null })

/**
 * A rule that never matches. It gets its run for each record, as each rule does. A rule that matches would also have one
 * more job for each record, for its actions, and this file is not about them.
 */
const addRule = (member: SignedInClient) =>
    insert(member, 'core/rules', {
        id: newId(),
        name: 'rule',
        scope: 'personal',
        owner: member.id,
        trigger_ref: 'widgets:part-added',
        conditions: {
            match: 'all',
            groups: [
                {
                    match: 'all',
                    conditions: [{ field: 'title', op: 'equals', value: 'another one' }],
                },
            ],
        },
        actions: [{ uid: 'a', ref: 'widgets:nothing', params: {} }],
    })

// The first test, because a rule of a later one waits for the records of each member
test('commits with more records than the most when no rule waits for them', async () => {
    const count = MAX_EVENTS_OF_WRITE + 1
    expect(await makeParts(await clients.signIn('member'), count)).toEqual(made(count))
})

test('commits with the most records, and each one starts the rule one time', async () => {
    const member = await clients.signIn('member')
    await addRule(member)
    expect(await makeParts(member, MAX_EVENTS_OF_WRITE)).toEqual(made(MAX_EVENTS_OF_WRITE))
    await settleJobs(server)

    const parts = await rows(member, 'widgets/parts')
    expect(parts).toHaveLength(MAX_EVENTS_OF_WRITE)
    const runs = await rows(member, 'core/rule_runs')
    expect(runs.map(run => run.record_id).sort()).toEqual(parts.map(({ id }) => id).sort())
    expect(runs.every(({ matched, error }) => matched === false && error === null)).toBe(true)
})

test('is refused with one record more, and writes nothing', async () => {
    const member = await clients.signIn('member')
    await addRule(member)
    const count = MAX_EVENTS_OF_WRITE + 1
    expect(await makeParts(member, count)).toEqual({
        count,
        answer: tooManyRecords(count, 1),
        reason: 'too_many_records',
    })
    expect(await rows(member, 'widgets/parts')).toEqual([])
})
