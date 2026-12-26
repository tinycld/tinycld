// An action of a package that does the rows that are left, on a real server that cuts its first job. With one `ctx.write`
// for each row, the second job got the stored answers of the first one for other rows: these rows stayed, and the step was
// good.

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { STEP_JOB } from '@tinycld/core/server/internal/automation/runs'
import {
    insert,
    rows,
    type SignedInClient,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const ITEMS = 10

const SCHEMA = `
import { and, collection, defineSchema, eq, int, relation, text, user } from '@ferrobase/client/schema'
const rules = { read: row => eq(row.owner, user.id), create: () => and(), update: () => and() }
export default defineSchema({
    boxes: collection({ fields: { title: text(), owner: relation('users') }, rules }),
    items: collection({ fields: { box: text(), owner: relation('users'), times: int({ default: 0 }) }, rules }),
    // One for each callback that committed
    visits: collection({ fields: { box: text(), owner: relation('users') }, rules }),
})
`

const SERVER = `
import { db, hooks, kv, rpc } from 'ferrobase:server'
import { provideAutomation } from '@tinycld/core/server/automation/registry'

const text = { type: 'text' }
const owner = { type: 'relation', target: 'users' }

// All the items together stay below the 1 s of a transaction
hooks.before('widgets/items', 'update', () => {
    const end = Date.now() + 25
    while (Date.now() < end) {}
})

/** The server ends a job after 1 s of JS with no wait. Only the first attempt for a box gets here with no mark. */
async function cutFirstAttempt(box) {
    if (await kv.set('cut ' + box, true, { ifAbsent: true })) for (;;) {}
}

const finish = async (tx, { id, times }) => void (await tx.update('widgets/items', id, { times: times + 1 }))

provideAutomation(
    'widgets',
    {
        triggers: [{ id: 'box-added', label: 'Added', collection: 'widgets/boxes', on: 'create', fields: ['title'] }],
        actions: [
            { id: 'each', label: 'Each', kind: 'native', params: [{ key: 'cutAfter', type: 'text' }] },
            { id: 'together', label: 'Together', kind: 'native' },
        ],
    },
    {
        server: { db, hooks, rpc },
        schema: {
            'widgets/boxes': { fields: { title: text, owner } },
            'widgets/items': { fields: { box: text, owner, times: { type: 'number' } } },
            'widgets/visits': { fields: { box: text, owner } },
        },
        actions: {
            each: {
                async run(ctx) {
                    const box = ctx.record.id
                    const left = await ctx.db.find('widgets/items', { where: { box: { _eq: box }, times: { _eq: 0 } } })
                    let writes = 0
                    for (const item of left) {
                        await ctx.write(tx => finish(tx, item))
                        writes++
                        if (writes === Number(ctx.params.cutAfter)) await cutFirstAttempt(box)
                    }
                },
            },
            together: {
                async run(ctx) {
                    const box = ctx.record.id
                    await ctx.write(async tx => {
                        const all = await tx.find('widgets/items', { where: { box: { _eq: box } } })
                        // The options of a read go on to the transaction
                        const [first] = await tx.find('widgets/items', { where: { box: { _eq: box } }, fields: ['box'] })
                        const one = await tx.get('widgets/items', first.id, { fields: ['box'] })
                        if ('times' in first || 'times' in one) throw new Error('a read lost its fields')
                        for (const item of all) await finish(tx, item)
                        await tx.create('widgets/visits', { box, owner: ctx.owner.id })
                    })
                    await cutFirstAttempt(box)
                },
            },
        },
    }
)

rpc.define('widgets.fill', async ({ box, owner, count }, ctx) => {
    await ctx.admin.db.transaction(async tx => {
        for (let index = 0; index < count; index++) await tx.create('widgets/items', { box, owner, times: 0 })
        await tx.create('widgets/boxes', { id: box, title: 'a box', owner })
    })
})
`

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({ 'schema.ts': SCHEMA, 'server/index.ts': SERVER })
    addPage(app)
    app.run(['migrate', 'generate', '--package', 'widgets', '--name', 'init'])
    // Beside the app, so `app.remove()` removes the log too
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

const cutJobs = () => linesOf(logs, 'job_attempt_failed', STEP_JOB).length

/** Adds a box with its items, whose rule has this one action, and waits for the end of the run. */
async function runOn(member: SignedInClient, action: { ref: string; params: Row }) {
    const rule = newId()
    await insert(member, 'core/rules', {
        id: rule,
        name: 'rule',
        scope: 'personal',
        owner: member.id,
        trigger_ref: 'widgets:box-added',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ...action }],
    })
    const before = cutJobs()
    const box = newId()
    await member.connection.call('widgets.fill', { box, owner: member.id, count: ITEMS })
    await settleJobs(server)
    const runs = (await rows(member, 'core/rule_runs')).filter(run => run.rule === rule)
    const items = (await rows(member, 'widgets/items')).filter(item => item.box === box)
    const visits = (await rows(member, 'widgets/visits')).filter(visit => visit.box === box)
    return {
        results: runs.map(run => run.results),
        times: items.map(({ times }) => Number(times)).sort(),
        visits: visits.length,
        cuts: cutJobs() - before,
    }
}

const timesOf = (done: number) =>
    Array.from({ length: ITEMS }, (_, index) => (index < ITEMS - done ? 0 : 1))

test.each([
    // The cut comes before the second call, so the second attempt makes it
    { cutAfter: 1, leastCuts: 1 },
    // The second call is in the first attempt, and its error comes before the cut
    { cutAfter: 4, leastCuts: 0 },
])('one write for each item that is left is an error, with a cut after $cutAfter', async given => {
    const { cutAfter, leastCuts } = given
    const member = await clients.signIn('member')
    const params = { cutAfter: String(cutAfter) }
    const { results, times, cuts } = await runOn(member, { ref: 'widgets:each', params })
    // Together, so that a failure shows the items that stay beside the result of the step
    expect({ results, times }).toEqual({
        results: [
            [
                {
                    ref: 'widgets:each',
                    status: 'error',
                    message: expect.stringContaining('more than one time'),
                },
            ],
        ],
        times: timesOf(1),
    })
    expect(cuts).toBeGreaterThanOrEqual(leastCuts)
})

test('one write for all the items does each one time, with a cut after it', async () => {
    const member = await clients.signIn('member')
    const { results, times, visits, cuts } = await runOn(member, {
        ref: 'widgets:together',
        params: {},
    })
    expect({ results, times, visits }).toEqual({
        results: [[{ ref: 'widgets:together', status: 'ok' }]],
        times: timesOf(ITEMS),
        visits: 1,
    })
    expect(cuts).toBeGreaterThanOrEqual(1)
})
