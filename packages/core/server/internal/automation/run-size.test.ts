// Runs whose rows do not fit in the memory of a job. One of them must not stop the runs after it.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { MAX_PLAN_BYTES } from '@tinycld/core/server/internal/automation/run-bounds'
import { type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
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
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

// No write of the engine makes such a row now, so SQL makes it. `size` is the characters of the text in the plan, and
// the first one has two bytes in the memory, so each other one has too.
const PROBE = `
import { jobs, rpc } from 'ferrobase:server'

rpc.define('core.probeSize', async ({ op, name, payload, rule, count, size, at, ended }, { admin: { db } }) => {
    if (op === 'job') return jobs.enqueue(name, payload)
    if (op === 'rule') return db.create('core/rules', payload)
    if (op === 'runs') return db.sql\`
        SELECT id, error, finished_at IS NOT NULL AS ended, run_plan IS NULL AS done, json_array_length(results) AS results
        FROM core_rule_runs WHERE rule = \${rule} ORDER BY id\`
    if (op === 'bodies') return db.sql\`
        INSERT INTO core_webhook_deliveries (id, source, delivery_id, received_at, body)
        WITH RECURSIVE one(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM one WHERE n < \${count})
        SELECT printf('%026d', n), 'widgets', '' || n, \${at}, hex(zeroblob(\${size} / 2)) FROM one\`
    if (op === 'deliveries') return db.sql\`SELECT count(*) AS count FROM core_webhook_deliveries\`
    await db.sql\`
        INSERT INTO core_rule_runs (id, rule, fired_at, matched, results, trigger_summary, run_plan, finished_at)
        WITH RECURSIVE run(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM run WHERE n < \${count})
        SELECT substr(r.id, 1, 20) || printf('%06d', n), r.id, \${at} + n, 1, '[]', '{}', json_object(
            'trigger', 'core:manual', 'owner', r.owner, 'depth', 0, 'evenIfOff', json('false'), 'actions', json(r.actions),
            'fields', json_array(json_object('key', 'x', 'label', 'X', 'type', 'text', 'value', '漢' || hex(zeroblob(\${size} / 2))))
        ), \${ended} FROM core_rules r, run WHERE r.id = \${rule}\`
})
`

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    allowSql(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    server = await startWithJobs(() =>
        startServer({ app: app.dir, binary: app.binary, env: 'test' })
    )
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

interface StoredRun {
    id: string
    error: string | null
    ended: number
    done: number
    results: number
}

const probe = (args: Row) => boss.connection.call('core.probeSize', args) as Promise<unknown>
const runsOf = async (rule: string) => (await probe({ op: 'runs', rule })) as StoredRun[]

/** The letter gives the order of the rules: a job takes them by their id. */
async function addRule(letter: string) {
    const id = `0000000000${letter}${'0'.repeat(15)}`
    const payload = {
        id,
        name: 'rule',
        scope: 'org',
        owner: boss.id,
        trigger_ref: 'core:manual',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Time' } }],
    }
    await probe({ op: 'rule', payload })
    return id
}

const addRuns = (
    rule: string,
    count: number,
    size: number,
    at = 1000,
    ended: number | null = null
) => probe({ op: 'add', rule, count, size, at, ended })

/** The errors of the jobs, which each test names. */
async function job(name: string, payload: Row) {
    const errors = new Set<string>()
    await probe({ op: 'job', name, payload })
    await settleJobs(server, {
        expected(error) {
            errors.add(error)
            return true
        },
    })
    return [...errors]
}

test('a run that no try can read ends, and the next run of its event starts', async () => {
    const [large, next] = [await addRule('A'), await addRule('B')]
    await addRuns(large, 1, 7_000_000)
    await addRuns(next, 1, 2)
    const runIds = [...(await runsOf(large)), ...(await runsOf(next))].map(({ id }) => id)
    const errors = await job('automation-step', { runIds, action: 0 })
    expect(errors.join()).toContain('memory')
    expect(await runsOf(large)).toMatchObject([
        {
            ended: 1,
            done: 1,
            results: 0,
            error: 'The server could not finish this run. It is not known if the last action was done.',
        },
    ])
    expect(await runsOf(next)).toMatchObject([{ ended: 1, done: 1, results: 1, error: null }])
})

test('a run with the largest plan does its action', async () => {
    const rule = await addRule('C')
    await addRuns(rule, 1, MAX_PLAN_BYTES - 1000)
    const runIds = (await runsOf(rule)).map(({ id }) => id)
    expect(await job('automation-step', { runIds, action: 0 })).toEqual([])
    expect(await runsOf(rule)).toMatchObject([{ ended: 1, results: 1, error: null }])
})

test('the prune reads no values, so the rules after a large one are pruned too', async () => {
    const [large, many] = [await addRule('D'), await addRule('E')]
    await addRuns(large, 230, 200_000, 1000, 2000)
    await addRuns(many, 3_000, 2, 1000, 2000)
    const errors = await job('automation-prune', {})
    const kept = await runsOf(large)
    expect([kept.length, (await runsOf(many)).length, errors.join()]).toEqual([200, 200, ''])
    expect(kept[0]?.id).toMatch(/000031$/)
})

test('the prune reads no body of a delivery, so the runs are pruned too', async () => {
    const rule = await addRule('H')
    await addRuns(rule, 210, 2, 1000, 2000)
    await probe({ op: 'bodies', count: 40, size: 1_048_576, at: 1000 })
    const errors = await job('automation-prune', {})
    const left = await probe({ op: 'deliveries' })
    expect([left, (await runsOf(rule)).length, errors.join()]).toEqual([[{ count: 0 }], 200, ''])
})

test('the job of the lost runs reads no values, so it ends all of them', async () => {
    const [large, next] = [await addRule('F'), await addRule('G')]
    await addRuns(large, 60, 500_000)
    await addRuns(next, 1, 2)
    const errors = await job('automation-lost-runs', {})
    const open = [...(await runsOf(large)), ...(await runsOf(next))].filter(run => !run.ended)
    expect([open.length, errors.join()]).toEqual([0, ''])
})
