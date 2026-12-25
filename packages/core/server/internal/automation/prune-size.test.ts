import { appendFileSync, globSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startServer } from '@ferrobase/client/testing'
import { ROUND_WAITS } from '@tinycld/core/server/internal/automation/prune'
import { type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    isLimitOfTime,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

// The prune of large rows. A job has 16 MiB in all, and a delivery has a body of 1 MiB at most.
const PROBE = `
import { jobs, rpc } from 'ferrobase:server'
rpc.define('core.probePrune', () => jobs.enqueue('automation-prune', {}))
`
const MIB = 1024 * 1024
const OLD = Date.now() - 40 * 24 * 60 * 60 * 1000
const RULES = ['01RU1E00000000000000000001', '01RU1E00000000000000000002']
const [FIRST = '', SECOND = ''] = RULES

let app: ScratchApp
let logs = ''
let server: TestServer
let clients: ReturnType<typeof testClients>
let boss: SignedInClient

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const core = join(app.dir, 'packages/core/server')
    writeFileSync(join(core, 'probe.ts'), PROBE)
    appendFileSync(join(core, 'index.ts'), "import './probe'\n")
    logs = join(app.dir, '../logs')
    mkdirSync(logs)
    vi.stubEnv('TMPDIR', logs)
    server = await startWithJobs(() =>
        startWithLog(logs, binary => startServer({ app: app.dir, binary, env: 'test' }))
    )
    vi.unstubAllEnvs()
    clients = testClients(server)
    boss = await clients.signIn('owner')
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

/** Writes to the database of the server: a job that made such rows would itself have too little memory. */
function sql(text: string, ...values: (string | number)[]) {
    const [path = ''] = globSync(join(logs, '*/*/db/data.sqlite'))
    const database = new DatabaseSync(path, { enableForeignKeyConstraints: false })
    try {
        database.exec('PRAGMA busy_timeout = 10000')
        return database.prepare(text).all(...values)
    } finally {
        database.close()
    }
}

const deliveries = () => Number(sql('SELECT count(*) AS n FROM core_webhook_deliveries')[0]?.n)
const runsOf = (rule: string) =>
    Number(sql('SELECT count(*) AS n FROM core_rule_runs WHERE rule = ?', rule)[0]?.n)

const COUNT = 'WITH RECURSIVE one(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM one WHERE n < ?)'
const ID = "'01' || hex(randomblob(12))"

const addDeliveries = (count: number, bytes: number) =>
    sql(
        `${COUNT} INSERT INTO core_webhook_deliveries (id, source, delivery_id, body, received_at)
        SELECT ${ID}, 'widgets', hex(randomblob(8)), ?, ? + n FROM one`,
        count,
        'a'.repeat(bytes),
        OLD
    )

/** Runs with an end. A message of an action has at most 500 characters. */
const addRuns = (rule: string, count: number, actions: number) =>
    sql(
        `${COUNT} INSERT INTO core_rule_runs (id, rule, fired_at, finished_at, matched, results)
        SELECT ${ID}, ?, ? + n, 1, 1, ? FROM one`,
        count,
        rule,
        OLD,
        JSON.stringify(
            Array.from({ length: actions }, () => ({
                ref: 'core:post-webhook',
                status: 'error',
                message: 'm'.repeat(500),
            }))
        )
    )

/** Runs the prune, and its next rounds while a busy machine passes a limit of time. Gives the lines of other errors. */
async function prune() {
    const failures = () => linesOf(logs, 'automation.prune', 'could not be')
    const first = failures().length
    let known = first
    await boss.connection.call('core.probePrune', null)
    await settleJobs(server)
    for (const wait of ROUND_WAITS) {
        const added = failures().slice(known)
        known += added.length
        if (!added.some(isLimitOfTime)) break
        await server.clock.advance(wait)
        await settleJobs(server)
    }
    return failures()
        .slice(first)
        .filter(line => !isLimitOfTime(line))
}

beforeEach(() => {
    for (const table of ['core_webhook_deliveries', 'core_rule_runs', 'core_rules']) {
        sql(`DELETE FROM ${table}`)
    }
    for (const id of RULES) {
        sql(
            `INSERT INTO core_rules (id, name, scope, owner, trigger_ref, conditions, actions)
            VALUES (?, 'rule', 'org', ?, 'core:manual', '{"match":"all","groups":[]}', '[]')`,
            id,
            boss.id
        )
    }
})

test('deletes 100 old deliveries of 1 MiB, and the old runs after them', async () => {
    addDeliveries(100, MIB)
    addRuns(FIRST, 250, 1)
    expect(await prune()).toEqual([])
    expect({ deliveries: deliveries(), runs: runsOf(FIRST) }).toEqual({ deliveries: 0, runs: 200 })
})

// The memory can end inside a `try`: a job that read the full rows can then end well, and all runs stay (G125)
test.each([50, 75, 100])('deletes the old runs with %i results each', async actions => {
    addRuns(FIRST, 300, actions)
    expect(await prune()).toEqual([])
    expect(runsOf(FIRST)).toBe(200)
})

test('a row that cannot go does not stop the rows and the rules after it', async () => {
    addDeliveries(30, MIB)
    addRuns(FIRST, 300, 100)
    addRuns(SECOND, 300, 100)
    const oldest = (table: string, date: string) =>
        String(sql(`SELECT id FROM ${table} ORDER BY ${date} LIMIT 1`)[0]?.id)
    const delivery = oldest('core_webhook_deliveries', 'received_at')
    const run = String(
        sql('SELECT id FROM core_rule_runs WHERE rule = ? ORDER BY fired_at LIMIT 1', FIRST)[0]?.id
    )
    const stop = (name: string, table: string, id: string) =>
        sql(`CREATE TRIGGER ${name} BEFORE DELETE ON ${table} WHEN OLD.id = '${id}'
            BEGIN SELECT RAISE(ABORT, 'this row stays'); END`)
    stop('probe_delivery', 'core_webhook_deliveries', delivery)
    stop('probe_run', 'core_rule_runs', run)
    try {
        await prune()
        // The rows of one transaction stay together
        expect(deliveries()).toBeGreaterThan(0)
        expect(deliveries()).toBeLessThanOrEqual(10)
        expect(runsOf(FIRST)).toBeGreaterThan(200)
        expect(runsOf(FIRST)).toBeLessThanOrEqual(210)
        expect(runsOf(SECOND)).toBe(200)
    } finally {
        sql('DROP TRIGGER probe_delivery')
        sql('DROP TRIGGER probe_run')
    }
})
