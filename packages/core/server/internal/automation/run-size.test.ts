// Runs and rules whose rows do not fit in the memory of a job. One of them must not stop the runs after it.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { MAX_PLAN_COST, memoryCost } from '@tinycld/core/server/internal/automation/memory-cost'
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
import { sizeOfRule } from '@tinycld/core/shared/internal/lib/automation/rule-size'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

// No write of the engine makes such a row now, so SQL makes it. `size` is the characters of the text in the plan, and
// the first one has two bytes in the memory, so each other one has too.
const PROBE = `
import { jobs, kv, rpc } from 'ferrobase:server'
import { startRun } from '@tinycld/core/server/internal/automation/engine'

jobs.define('probe-memory', async () => {
    try {
        const texts = []
        while (true) texts.push('漢'.repeat(100_000) + texts.length)
    } catch {
        await kv.set('after the end', 'catch')
    } finally {
        await kv.set('after the end', 'finally')
    }
})

rpc.define('core.probeSize', async ({ op, name, payload, rule, count, first, last, size, at, ended }, { admin: { db } }) => {
    if (op === 'job') return jobs.enqueue(name, payload)
    if (op === 'after the end') return kv.get(op)
    if (op === 'rule') return void (await db.create('core/rules', payload))
    // Past the save, which refuses a rule that is so large
    if (op === 'actions') return void (await db.sql\`UPDATE core_rules SET actions = \${payload}, size = \${size} WHERE id = \${rule}\`)
    // More than a call can bring: \`count\` actions with \`size\` characters each
    if (op === 'grow') return void (await db.sql\`
        UPDATE core_rules SET size = 1e9, actions = (
            WITH RECURSIVE one(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM one WHERE n < \${count})
            SELECT json_group_array(json_object('uid', '' || n, 'ref', 'core:notify', 'params',
                json_object('title', '漢' || hex(zeroblob(\${size} / 2))))) FROM one
        ) WHERE id = \${rule}\`)
    if (op === 'start') return db.transaction(tx => startRun(tx, { ruleId: rule, record: null, depth: 0 }))
    if (op === 'failures') return db.sql\`SELECT enabled, failed_runs AS failed FROM core_rules WHERE id = \${rule}\`
    if (op === 'runs') return db.sql\`
        SELECT id, error, finished_at IS NOT NULL AS ended, run_plan IS NULL AS done, json_array_length(results) AS results
        FROM core_rule_runs WHERE rule = \${rule} ORDER BY id\`
    if (op === 'done') return void (await db.sql\`
        UPDATE core_rule_runs SET results = (
            WITH RECURSIVE one(n) AS (SELECT 1 WHERE \${count} > 0 UNION ALL SELECT n + 1 FROM one WHERE n < \${count})
            SELECT json_group_array(json_object('ref', 'core:notify', 'status', 'ok')) FROM one
        ) WHERE rule = \${rule}\`)
    if (op === 'bodies') return db.sql\`
        INSERT INTO core_webhook_deliveries (id, source, delivery_id, received_at, body)
        WITH RECURSIVE one(n) AS (SELECT \${first} UNION ALL SELECT n + 1 FROM one WHERE n < \${last})
        SELECT printf('%026d', n), 'widgets', '' || n, \${at}, hex(zeroblob(\${size} / 2)) FROM one\`
    if (op === 'deliveries') return db.sql\`SELECT count(*) AS count FROM core_webhook_deliveries\`
    await db.sql\`
        INSERT INTO core_rule_runs (id, rule, fired_at, matched, results, trigger_summary, run_plan, finished_at)
        WITH RECURSIVE run(n) AS (SELECT \${first} UNION ALL SELECT n + 1 FROM run WHERE n < \${last})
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
    // For one test only, of the memory: a rule of 3.3 MB, which no save takes. The hook that turns it off copies the row
    // (G120), and that needs 35 to 50 ms on a Mac, too near to the real 100 ms for a slow machine. The others pass at 12 ms
    vi.stubEnv('FERROBASE_SERVER_CODE_HOOK_LIMIT_MS', '5000')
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
    vi.unstubAllEnvs()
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
async function addRule(letter: string, values: Row = {}) {
    const id = `0000000000${letter}${'0'.repeat(15)}`
    const payload = {
        id,
        name: 'rule',
        scope: 'org',
        owner: boss.id,
        trigger_ref: 'core:manual',
        conditions: { match: 'all', groups: [] },
        actions: smallActions(1),
        ...values,
    }
    await probe({ op: 'rule', payload })
    return id
}

/** A rule with more or longer actions than a save takes. */
async function addLargeRule(letter: string, actions: Row[], values: Row = {}) {
    const id = await addRule(letter, values)
    const size = sizeOfRule({ name: 'rule', actions })
    await probe({ op: 'actions', rule: id, payload: JSON.stringify(actions), size })
    return id
}

const smallActions = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        uid: `${index}`,
        ref: 'core:notify',
        params: { title: 'Time' },
    }))

const failuresOf = async (rule: string) => {
    const [state] = (await probe({ op: 'failures', rule })) as { enabled: number; failed: number }[]
    return state
}

/** The text that one statement of a seed writes. */
const SEED_STATEMENT = 4_000_000

// A write has the CPU limit of a transaction, 1 s. One statement with all the large rows of a test takes about as long,
// so on a machine with much load it ends with `hook_timeout`
async function seed(op: string, count: number, size: number, values: Row) {
    const rows = Math.max(1, Math.floor(SEED_STATEMENT / size))
    for (let first = 1; first <= count; first += rows)
        await probe({ ...values, op, size, first, last: Math.min(count, first + rows - 1) })
}

const addRuns = (
    rule: string,
    count: number,
    size: number,
    at = 1000,
    ended: number | null = null
) => seed('add', count, size, { rule, at, ended })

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

/** Starts a run as a schedule does, and gives the errors of its jobs. */
async function start(rule: string) {
    const errors = new Set<string>()
    await probe({ op: 'start', rule })
    await settleJobs(server, {
        expected(error) {
            errors.add(error)
            return true
        },
    })
    return [...errors]
}

// The size of a rule does not count that a control character has six characters in JSON, and the cost of a plan does
test('a rule whose actions do not fit in a plan does nothing, and goes off after 20 runs', async () => {
    const params = { title: '\u0001'.repeat(120_000) }
    const actions = [{ uid: 'a', ref: 'core:notify', params }]
    const rule = await addLargeRule('J', actions, { failed_runs: 18 })
    expect(await start(rule)).toEqual([])
    expect(await failuresOf(rule)).toEqual({ enabled: 1, failed: 19 })
    expect(await start(rule)).toEqual([])
    expect(await failuresOf(rule)).toEqual({ enabled: 0, failed: 20 })
    const refused = {
        ended: 1,
        done: 1,
        results: 0,
        error: 'The values of this record and the actions of this rule are too large together. No action was done.',
    }
    expect(await runsOf(rule)).toMatchObject([refused, refused])
})

// The `catch` blocks of the jobs need no guard for the end of the memory, because of this
test('no code of a job runs after the end of its memory, also with a `catch`', async () => {
    const errors = await job('probe-memory', {})
    expect(errors.join()).toContain('out_of_memory')
    expect(await probe({ op: 'after the end' })).toBeNull()
})

test.each([
    [
        'has more bytes than one read may give',
        'A',
        'B',
        1,
        7_000_000,
        'the rows pass the default read bound',
    ],
    // Less than 4 MiB of JSON
    ['fills the memory with small actions', 'P', 'Q', 40_000, 2, 'out_of_memory'],
])('a run that %s ends and counts, and the next run of its event starts', async (_what, first, second, actions, size, cause) => {
    const large = await addRule(first, { failed_runs: 19 })
    const next = await addRule(second)
    await probe({ op: 'grow', rule: large, count: actions, size: 2 })
    // Of now: the tries move the clock, which can pass 03:37, and then the job of the lost runs ends old ones that wait
    await addRuns(large, 1, size, Date.now())
    await addRuns(next, 1, 2, Date.now())
    // Only the run is large: the count writes the rule
    await probe({ op: 'grow', rule: large, count: 1, size: 2 })
    const runIds = [...(await runsOf(large)), ...(await runsOf(next))].map(({ id }) => id)
    const errors = await job('automation-step', { runIds, action: 0 })
    expect(errors.join()).toContain(cause)
    expect(await runsOf(large)).toMatchObject([
        {
            ended: 1,
            done: 1,
            results: 0,
            error: 'The server could not finish this run. It is not known if the last action was done.',
        },
    ])
    expect(await runsOf(next)).toMatchObject([{ ended: 1, done: 1, results: 1, error: null }])
    // Else each event would take all the tries again, for ever
    expect(await failuresOf(large)).toEqual({ enabled: 0, failed: 20 })
})

// The margin of `MAX_PLAN_COST`: these plans are two times as large
test.each([
    ['C', 'text', 1, MAX_PLAN_COST],
    ['K', 'small actions', Math.floor((2 * MAX_PLAN_COST) / memoryCost(smallActions(1))), 2],
])('a run with two times the largest plan does its last action (%s, %s)', async (letter, _what, actions, size) => {
    const rule = await addLargeRule(letter, smallActions(actions))
    await addRuns(rule, 1, size, Date.now())
    await probe({ op: 'done', rule, count: actions - 1 })
    const runIds = (await runsOf(rule)).map(({ id }) => id)
    expect(await job('automation-step', { runIds, action: actions - 1 })).toEqual([])
    expect(await runsOf(rule)).toMatchObject([{ ended: 1, results: actions, error: null }])
})

// The job must not get the record back from its write
test('a rule goes off also when its record does not fit in the job', async () => {
    const rule = await addRule('N')
    await probe({ op: 'grow', rule, count: 1, size: 3_300_000 })
    expect(await job('automation-too-large', { ruleId: rule })).toEqual([])
    expect(await failuresOf(rule)).toMatchObject({ enabled: 0 })
    expect(await runsOf(rule)).toMatchObject([
        {
            ended: 1,
            error: expect.stringMatching('^This rule is too large to run, so it is off now'),
        },
    ])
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
    await seed('bodies', 40, 1_048_576, { at: 1000 })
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
