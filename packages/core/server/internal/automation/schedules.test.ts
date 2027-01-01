import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId, type Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { fakeRuleReads } from '@tinycld/core/server/internal/automation/fake-rule-reads'
import {
    runDueRules,
    type SchedulesPayload,
} from '@tinycld/core/server/internal/automation/schedules'
import {
    insert,
    remove,
    type SignedInClient,
    testClients,
    update,
} from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    isLimitOfTime,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, describe, expect, onTestFinished, test, vi } from 'vitest'

// Only server code can put a rule in a state that no save gives, and only it has the jobs
const PROBE = `
import { db, hooks, jobs, kv, reject, rpc } from 'ferrobase:server'

hooks.before('core/rule_runs', 'create', async ({ record, db }) => {
    const rule = await db.get('core/rules', record.rule)
    if (rule?.name === 'refuses its run') throw reject('refused', 'No run.')
})

// Turns the rules on, with a time that is due. One transaction, so that no other job sees them before these jobs are there
jobs.define('probe-due', async ({ payload: { ids, jobs: count, times = [], cursor = {} }, db }) => {
    await db.transaction(async tx => {
        for (const [index, id] of ids.entries()) {
            const next_run_at = times[index] ?? Date.now() - 1000
            await tx.update('core/rules', id, { enabled: true, next_run_at })
        }
        for (let job = 0; job < count; job++) await jobs.enqueue('automation-schedules', cursor)
    })
})

rpc.define('core.probeSchedules', async ({ op, name, payload, id }, ctx) => {
    if (op === 'job') return jobs.enqueue(name, payload)
    if (op === 'mute') return kv.set('no job without cursor', payload)
    if (op === 'rule') return ctx.admin.db.get('core/rules', id)
    return ctx.admin.db.find('core/rule_runs', { where: { rule: { _eq: id } }, limit: 1000 })
})
`

const JOB =
    'jobs.define<SchedulesPayload>(SCHEDULES_JOB, ({ payload, db }) => runDueRules(payload, db, server))\n'
const JOB_WITH_MUTE = `
jobs.define<SchedulesPayload>(SCHEDULES_JOB, async ({ payload, db }) => {
    if (!payload.after && (await kv.get('no job without cursor'))) return
    await runDueRules(payload, db, server)
})
`

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

let app: ScratchApp
let logs: string
let server: TestServer
let clients: ReturnType<typeof testClients>

beforeAll(async () => {
    app = makeScratchApp({})
    addPage(app)
    const entry = join(app.dir, 'packages/core/server/index.ts')
    writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
    writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
    const engine = join(app.dir, 'packages/core/server/internal/automation/engine.ts')
    const code = readFileSync(engine, 'utf8')
    if (!code.includes(JOB)) throw new Error(`${engine} has no '${JOB}'`)
    writeFileSync(engine, code.replace(JOB, JOB_WITH_MUTE))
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

async function advance(ms: number) {
    await server.clock.advance(ms)
    boss = undefined
    await settle()
}

/** The rules that a job could not start because of a limit of time. They stay due. */
const lateRules = () =>
    linesOf(logs, 'automation.schedule', 'could not start its rule').filter(isLimitOfTime)
let known = 0

/**
 * Waits for the jobs, and starts the job of the schedules again while a rule passed a limit of time. The job writes such
 * an error to its log and has a good end, so the rule would wait for the job of the next minute. That job has no cursor.
 */
async function settle(cursor: Row = {}) {
    await settleJobs(server)
    for (let runs = 1; lateRules().length > known; runs++) {
        expect(runs, lateRules().join('\n')).toBeLessThan(10)
        known = lateRules().length
        await probe({ op: 'job', name: 'automation-schedules', payload: cursor })
        await settleJobs(server)
    }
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
        trigger_config: { cron: '0 0 1 1 *' },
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

/**
 * A rule for `probe-due`, which turns it on. The hook of the rules reads the clock of the machine, and the job of each
 * minute the one of the test. So after a move of the clock a new rule that is on can be due at once, and run before its test
 * asks for it.
 */
const makeRuleThatIsOff = (client: SignedInClient, values: Row = {}) =>
    makeRule(client, { enabled: false, ...values })

async function job(name: string, payload: Row & { cursor?: Row }) {
    await probe({ op: 'job', name, payload })
    await settle(payload.cursor)
}

describe('a schedule', () => {
    test('runs at its time, one time after days with no server, and not while off', async () => {
        const member = await clients.signIn('member')
        // A full hour that is some hours away, at each time of the day
        const now = await server.clock.advance(0)
        const time = now - (now % HOUR) + 6 * HOUR
        const daily = { trigger_config: { cron: `0 ${new Date(time).getUTCHours()} * * *` } }
        const id = await makeRule(member, daily)
        // Before the clock moves: see `makeRuleThatIsOff`
        const off = await makeRule(member, { ...daily, enabled: false })
        const toOff = await makeRule(member, daily)
        await update(member, 'core/rules', toOff, { enabled: false })
        // Not one minute: a job that fails some tries moves the clock too
        await advanceTo(time - 5 * MINUTE)
        expect(await runsOf(id)).toEqual([])
        await advanceTo(time)
        expect(await runsOf(id)).toMatchObject([{ matched: true, record_id: null }])
        // The job has no user: else the hook of the rules would keep the old time
        expect(await ruleOf(id)).toMatchObject({ next_run_at: time + DAY })

        // The server was off: one run, not three
        await advance(3 * DAY)
        expect(await runsOf(id)).toHaveLength(2)
        expect(await ruleOf(id)).toMatchObject({ next_run_at: time + 4 * DAY })
        expect(await runsOf(off)).toEqual([])
        expect(await runsOf(toOff)).toEqual([])
    })

    test('runs one time for one time, also with two jobs at one time', async () => {
        const member = await clients.signIn('member')
        const ids = [await makeRuleThatIsOff(member), await makeRuleThatIsOff(member)]
        await job('probe-due', { ids, jobs: 2 })
        for (const id of ids) expect(await runsOf(id)).toHaveLength(1)
        await job('automation-schedules', {})
        for (const id of ids) expect(await runsOf(id)).toHaveLength(1)
    })

    test('a job with a cursor runs only the due rules after it', async () => {
        const member = await clients.signIn('member')
        const ids: string[] = []
        for (let count = 0; count < 5; count++) ids.push(await makeRuleThatIsOff(member))
        ids.sort()
        const cursor = { after: ids[2] }
        // The job of each minute has no cursor and would run the others too, so it does nothing in this test
        onTestFinished(async () => {
            await probe({ op: 'mute', payload: false })
        })
        await probe({ op: 'mute', payload: true })
        // One that started before can still be at work
        await settle()
        await job('probe-due', { ids, jobs: 1, cursor })
        for (const id of ids.slice(3)) expect(await runsOf(id)).toHaveLength(1)
        for (const id of ids.slice(0, 3)) expect(await runsOf(id)).toEqual([])
        for (const id of ids) await remove(member, 'core/rules', id)
    })

    test('a cron that the server cannot read stops only its rule', async () => {
        const member = await clients.signIn('member')
        // A save refuses a wrong cron. A rule with no cron and with a time is as near as a server can get to one
        const manual = { trigger_ref: 'core:manual', trigger_config: {} }
        const broken = await makeRuleThatIsOff(member, manual)
        const sound = await makeRuleThatIsOff(member)
        await job('probe-due', { ids: [broken, sound], jobs: 1 })
        expect(await ruleOf(broken)).toMatchObject({ next_run_at: null, enabled: true })
        expect(await runsOf(broken)).toEqual([])
        expect(await runsOf(sound)).toHaveLength(1)
    })

    test('an error of one rule does not stop the others', async () => {
        const member = await clients.signIn('member')
        const failing = await makeRuleThatIsOff(member, { name: 'refuses its run' })
        const sound = await makeRuleThatIsOff(member)
        // The job takes the failing rule first, because its id is lower
        await job('probe-due', { ids: [failing, sound], jobs: 1 })
        expect(await runsOf(sound)).toHaveLength(1)
        expect(await runsOf(failing)).toEqual([])
        // Its time did not move, so it stays due
        const { next_run_at } = await ruleOf(failing)
        expect(next_run_at).toEqual(expect.any(Number))
        expect(Number(next_run_at)).toBeLessThan(await server.clock.advance(0))
        await remove(member, 'core/rules', failing)
    })
})

describe('the job with a fake database', () => {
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
            find: async () => [],
            update: vi.fn(),
            create: async () => {
                throw new Error('no run')
            },
        }
        const db = {
            ...fakeRuleReads(() => rules),
            transaction: (run: (handle: typeof tx) => unknown) => run(tx),
        }
        const server = {
            jobs: { enqueue: vi.fn() },
            kv: {},
            log: { warn: vi.fn(), error: vi.fn() },
        }
        const run = (payload: SchedulesPayload = {}) =>
            runDueRules(payload, ...([db, server] as unknown as [never, never]))
        return { tx, db, server, run }
    }
    const manyDue = (count: number) =>
        Array.from({ length: count }, (_, index) =>
            due(`${10_000 + index}`.padStart(26, '0'), '* * * * *')
        )

    test('a job with time for all starts each rule one time, and no other job', async () => {
        const rules = manyDue(2_500)
        const { tx, server, run } = fake(rules)
        await run()
        expect(tx.update.mock.calls.map(([, id]) => id)).toEqual(rules.map(({ id }) => id))
        expect(server.jobs.enqueue).not.toHaveBeenCalled()
    })

    // Else each job reads them all again, and with too many of them no job comes to its first rule
    test('a job reads only the start of a very long list', async () => {
        let now = 10
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const rules = manyDue(20_000)
        const { tx, db, server, run } = fake(rules)
        const read = vi.spyOn(db, 'aggregate')
        tx.update.mockImplementation(() => {
            now += 6_000
        })
        await run()
        const after = rules[0]?.id
        expect(server.jobs.enqueue).toHaveBeenCalledWith('automation-schedules', { after })
        expect(read.mock.calls.length).toBeLessThan(20)
        vi.restoreAllMocks()
    })

    test('name the rule with a wrong cron, and the rule with an error', async () => {
        const { server, tx, run } = fake([due('wrong', 'never'), due('failing', '* * * * *')])
        await run()
        expect(server.log.warn).toHaveBeenCalledWith('automation.schedule', expect.any(String), {
            ruleId: 'wrong',
        })
        expect(tx.update).toHaveBeenCalledWith('core/rules', 'wrong', { next_run_at: null })
        expect(server.log.error).toHaveBeenCalledWith('automation.schedule', expect.any(String), {
            ruleId: 'failing',
            error: 'Error',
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
            after: 'b',
        })
        vi.restoreAllMocks()
    })
})
