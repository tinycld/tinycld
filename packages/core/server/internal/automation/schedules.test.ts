import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { runDueRules } from '@tinycld/core/server/internal/automation/schedules'
import {
    insert,
    remove,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import type { TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// Only server code can put a rule in a state that no save gives, and only it has the jobs
const PROBE = `
import { db, hooks, jobs, reject, rpc } from 'ferrobase:server'

hooks.before('core/rule_runs', 'create', async ({ record, db }) => {
    const rule = await db.get('core/rules', record.rule)
    if (rule?.name === 'refuses its run') throw reject('refused', 'No run.')
})

// One transaction, so that no other job sees the time before the two jobs are there
jobs.define('probe-due', async ({ payload: { ids, jobs: count }, db }) => {
    await db.transaction(async tx => {
        for (const id of ids) await tx.update('core/rules', id, { next_run_at: Date.now() - 1000 })
        for (let job = 0; job < count; job++) await jobs.enqueue('automation-schedules', {})
    })
})

rpc.define('core.probeSchedules', async ({ op, name, payload, id }, ctx) => {
    if (op === 'job') return jobs.enqueue(name, payload)
    if (op === 'rule') return ctx.admin.db.get('core/rules', id)
    // Not by the ids: one filter takes at most 100 values
    if (op === 'allRuns') return ctx.admin.db.find('core/rule_runs', { limit: 1000 })
    return ctx.admin.db.find('core/rule_runs', { where: { rule: { _eq: id } }, limit: 1000 })
})
`

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

let app: ScratchApp
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    server = await startServer({ app: app.dir, binary: app.binary, env: 'test' })
    clients = testClients(server)
})

afterAll(async () => {
    clients?.close()
    await server?.stop()
    app?.remove()
})

async function settle() {
    await server.hooks.settled()
    await server.jobs.idle()
}

/** The next 08:00 UTC of the clock of the server. */
async function nextEight() {
    const now = await server.clock.advance(0)
    const today = now - (now % DAY) + DAY / 3
    return today > now ? today : today + DAY
}

async function advance(ms: number) {
    await server.clock.advance(ms)
    boss = undefined
    await settle()
}

const advanceTo = async (time: number) => advance(time - (await server.clock.advance(0)))

// One client until the clock moves by days, which ends its session
let boss: SignedInClient | undefined

async function probe(args: Row) {
    boss ??= await clients.signIn('owner')
    return boss.connection.call('core.probeSchedules', args) as Promise<unknown>
}
const ruleOf = async (id: string) => (await probe({ op: 'rule', id })) as Row
const runsOf = async (id: string) => (await probe({ op: 'runs', id })) as Row[]

function newRule(client: SignedInClient, values: Row = {}) {
    return {
        id: newId(),
        name: 'rule',
        scope: 'personal',
        owner: client.id,
        trigger_ref: 'core:schedule',
        trigger_config: { cron: '0 8 * * *' },
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Time' } }],
        ...values,
    }
}

async function makeRule(client: SignedInClient, values: Row = {}) {
    const row = newRule(client, values)
    await insert(client, 'core/rules', row)
    return row.id
}

async function job(name: string, payload: Row) {
    await probe({ op: 'job', name, payload })
    await settle()
}

describe('a schedule', () => {
    test('runs at its time, one time after days with no server, and not while off', async () => {
        const member = await clients.signIn('member')
        const eight = await nextEight()
        const id = await makeRule(member)
        await advanceTo(eight - MINUTE)
        expect(await runsOf(id)).toEqual([])
        await advanceTo(eight)
        expect(await runsOf(id)).toMatchObject([{ matched: true, record_id: null }])
        // The job has no user: else the hook of the rules would keep the old time
        expect(await ruleOf(id)).toMatchObject({ next_run_at: eight + DAY })

        // The server was off: one run, not three
        await advance(3 * DAY)
        expect(await runsOf(id)).toHaveLength(2)
        expect(await ruleOf(id)).toMatchObject({ next_run_at: eight + 4 * DAY })

        const later = await clients.signIn('member')
        const off = await makeRule(later, { enabled: false })
        const toOff = await makeRule(later)
        await update(later, 'core/rules', toOff, { enabled: false })
        await advance(DAY)
        expect(await runsOf(off)).toEqual([])
        expect(await runsOf(toOff)).toEqual([])
    })

    test('runs one time for one time, also with two jobs at one time', async () => {
        const member = await clients.signIn('member')
        const ids = [await makeRule(member), await makeRule(member)]
        await job('probe-due', { ids, jobs: 2 })
        for (const id of ids) expect(await runsOf(id)).toHaveLength(1)
        await job('automation-schedules', {})
        for (const id of ids) expect(await runsOf(id)).toHaveLength(1)
    })

    test('runs each due rule, also more than one batch', async () => {
        const member = await clients.signIn('member')
        const rules = Array.from({ length: 120 }, () => newRule(member))
        const ids = rules.map(row => row.id)
        await member.connection.write(
            rules.map(row => ({ op: 'insert' as const, collection: 'core/rules', row })),
            { jsonFields: new Set(['trigger_config', 'conditions', 'actions']) }
        )
        await job('probe-due', { ids, jobs: 1 })
        const all = (await probe({ op: 'allRuns' })) as Row[]
        const mine = all.map(run => String(run.rule)).filter(rule => ids.includes(rule))
        expect(mine.sort()).toEqual([...ids].sort())
        await member.connection.write(
            ids.map(id => ({ op: 'delete' as const, collection: 'core/rules', id }))
        )
    })

    test('a cron that the server cannot read stops only its rule', async () => {
        const member = await clients.signIn('member')
        // A save refuses a wrong cron. A rule with no cron and with a time is as near as a server can get to one
        const broken = await makeRule(member, { trigger_ref: 'core:manual', trigger_config: {} })
        const sound = await makeRule(member)
        await job('probe-due', { ids: [broken, sound], jobs: 1 })
        expect(await ruleOf(broken)).toMatchObject({ next_run_at: null, enabled: true })
        expect(await runsOf(broken)).toEqual([])
        expect(await runsOf(sound)).toHaveLength(1)
    })

    test('an error of one rule does not stop the others', async () => {
        const member = await clients.signIn('member')
        const failing = await makeRule(member, { name: 'refuses its run' })
        const sound = await makeRule(member)
        // The job takes the failing rule first: its time is not after that of the other, and its id is lower
        await job('probe-due', { ids: [failing, sound], jobs: 1 })
        expect(await runsOf(sound)).toHaveLength(1)
        expect(await runsOf(failing)).toEqual([])
        // Its time did not move, so it stays due
        expect(Number((await ruleOf(failing)).next_run_at)).toBeLessThan(await nextEight())
        await remove(member, 'core/rules', failing)
    })
})

describe('the warnings of the job', () => {
    const due = (id: string, cron: string) => ({
        id,
        enabled: true,
        trigger_ref: 'core:schedule',
        trigger_config: { cron },
        next_run_at: 1,
    })

    function fake(rules: ReturnType<typeof due>[]) {
        const tx = {
            get: async (_: string, id: string) => rules.find(rule => rule.id === id),
            update: vi.fn(),
            create: async () => {
                throw new Error('no run')
            },
        }
        const db = {
            find: async () => rules,
            transaction: (run: (handle: typeof tx) => unknown) => run(tx),
        }
        const server = {
            jobs: { enqueue: vi.fn() },
            kv: {},
            log: { warn: vi.fn(), error: vi.fn() },
        }
        const run = () => runDueRules({}, ...([db, server] as unknown as [never, never]))
        return { tx, server, run }
    }

    test('name the rule with a wrong cron, and the rule with an error', async () => {
        const { server, tx, run } = fake([due('wrong', 'never'), due('failing', '* * * * *')])
        await run()
        expect(server.log.warn).toHaveBeenCalledWith('automation.schedule', expect.any(String), {
            ruleId: 'wrong',
        })
        expect(tx.update).toHaveBeenCalledWith('core/rules', 'wrong', { next_run_at: null })
        expect(server.log.error).toHaveBeenCalledWith('automation.schedule', expect.any(String), {
            ruleId: 'failing',
            error: 'Error: no run',
        })
    })

    test('a job that has no more time hands the next rules to a new job', async () => {
        let now = 10
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const rules = ['a', 'b', 'c'].map(id => due(id, '* * * * *'))
        const { server, tx, run } = fake(rules)
        // Each rule takes 3 s, so the job has time for two
        tx.update.mockImplementation(() => {
            now += 3_000
        })
        await run()
        expect(tx.update).toHaveBeenCalledTimes(2)
        expect(server.jobs.enqueue).toHaveBeenCalledWith('automation-schedules', {
            after: { at: 1, id: 'b' },
        })
        vi.restoreAllMocks()
    })
})
