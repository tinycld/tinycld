import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import {
    type PrunePayload,
    prune,
    ROUND_WAITS,
} from '@tinycld/core/server/internal/automation/prune'
import { type SignedInClient, testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import { linesOf, startWithLog } from '@tinycld/core/server/internal/server-log'
import {
    isLimitOfTime,
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

// No client writes a run or a delivery
const PROBE = `
import { jobs, newId, rpc } from 'ferrobase:server'

jobs.define('probe-rows', async ({ payload: { collection, rows }, db }) => {
    for (let start = 0; start < rows.length; start += 500) {
        const batch = rows.slice(start, start + 500)
        await db.batch(batch.map(record => ({ create: collection, record })))
    }
})

rpc.define('core.probePrune', async ({ op, name, payload, collection, where }, ctx) => {
    if (op === 'job') return jobs.enqueue(name, payload)
    if (op === 'count') {
        const [all] = await ctx.admin.db.aggregate(collection, { where, measures: [{ fn: 'count', as: 'n' }] })
        return all.values.n
    }
    return ctx.admin.db.find(collection, { where, limit: 1000 })
})
`

const HOUR = 3_600_000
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

// One client until the clock moves by days, which ends its session
let boss: SignedInClient | undefined

async function probe(args: Row) {
    boss ??= await clients.signIn('owner')
    return boss.connection.call('core.probePrune', args) as Promise<unknown>
}

async function job(name: string, payload: Row) {
    await probe({ op: 'job', name, payload })
    await settleJobs(server)
}

const pruneOnce = () => job('automation-prune', {})

/**
 * Runs the prune with `start`, and moves the clock to each of its next rounds while a delete passed a limit of time.
 * `settleJobs` does not wait for a job with a delay.
 */
async function pruneAll(start = pruneOnce) {
    const failures = () => linesOf(logs, 'automation.prune', 'could not be deleted')
    let known = failures().length
    await start()
    for (const wait of ROUND_WAITS) {
        const added = failures().slice(known)
        expect(added.filter(line => !isLimitOfTime(line))).toEqual([])
        if (added.length === 0) return
        known += added.length
        await server.clock.advance(wait)
        await settleJobs(server)
    }
    expect(failures().slice(known)).toEqual([])
}

const add = (collection: string, rows: Row[]) => job('probe-rows', { collection, rows })
const count = (collection: string, where: Row) => probe({ op: 'count', collection, where })
const find = async (collection: string, where: Row) =>
    (await probe({ op: 'find', collection, where })) as Row[]

/** Ids in the order of `index`, and lower than each id that the server makes. */
const id = (kind: number, index: number) => `0000000000${kind}${String(index).padStart(15, '0')}`

async function addRules(kind: number, total: number) {
    const owner = await clients.signIn('owner')
    const rows = Array.from({ length: total }, (_, index) => ({
        id: id(kind, index),
        name: 'rule',
        // One person cannot have so many personal rules
        scope: 'org',
        owner: owner.id,
        trigger_ref: 'core:manual',
        conditions: { match: 'all', groups: [] },
        actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Time' } }],
    }))
    await add('core/rules', rows)
    return rows.map(row => row.id)
}

const run = (rule: string, kind: number, index: number, values: Row) => ({
    id: id(kind, index),
    rule,
    results: [],
    ...values,
})
const runsOfRule = (rule: string) => ({ rule: { _eq: rule } })

describe('the prune', () => {
    test('keeps the newest 200 runs of each rule, and young runs with no end', async () => {
        const [busy = '', quiet = ''] = await addRules(1, 2)
        const now = await server.clock.advance(0)
        const old = now - 3 * DAY
        const ended = (at: number) => ({ fired_at: at, finished_at: at })
        await add('core/rule_runs', [
            // Two times only: each run of one time has its place by its id
            ...Array.from({ length: 260 }, (_, index) =>
                run(busy, 2, index, ended(index < 130 ? old : old + HOUR))
            ),
            run(busy, 3, 1, { fired_at: old - HOUR }),
            run(busy, 3, 2, ended(old - HOUR)),
            ...[1, 2, 3].map(index => run(quiet, 4, index, ended(old))),
        ])
        const young = run(busy, 3, 3, { fired_at: now - DAY + HOUR })
        const newer = Array.from({ length: 200 }, (_, index) => run(quiet, 5, index, ended(now)))
        await add('core/rule_runs', newer)
        // The young run with no end is not one of the newest 200 of the busy rule
        await add(
            'core/rule_runs',
            Array.from({ length: 200 }, (_, index) => run(busy, 6, index, ended(now)))
        )
        await add('core/rule_runs', [young])

        await pruneAll()

        const kept = await find('core/rule_runs', runsOfRule(busy))
        expect(kept.filter(row => row.id !== young.id)).toHaveLength(200)
        expect(kept.map(row => row.id)).toContain(young.id)
        expect(await count('core/rule_runs', runsOfRule(quiet))).toBe(200)
        expect(await find('core/rule_runs', { id: { _eq: id(4, 1) } })).toEqual([])
    })

    test('takes the older of two runs of one time by its id', async () => {
        const [rule = ''] = await addRules(7, 1)
        const at = (await server.clock.advance(0)) - 3 * DAY
        const rows = Array.from({ length: 203 }, (_, index) =>
            run(rule, 8, index, { fired_at: at, finished_at: at })
        )
        await add('core/rule_runs', rows)
        await pruneAll()
        const kept = await find('core/rule_runs', runsOfRule(rule))
        expect(kept.map(row => row.id).sort()).toEqual(rows.slice(3).map(row => row.id))
    })

    test('finds a rule after the first 100', async () => {
        const rules = await addRules(9, 130)
        const last = rules[129] ?? ''
        const at = (await server.clock.advance(0)) - 3 * DAY
        await add(
            'core/rule_runs',
            Array.from({ length: 450 }, (_, index) =>
                run(last, 2, 1000 + index, { fired_at: at, finished_at: at })
            )
        )
        await pruneAll()
        expect(await count('core/rule_runs', runsOfRule(last))).toBe(200)
    })

    test('runs each day, and deletes each delivery older than 7 days', async () => {
        const now = await server.clock.advance(0)
        const delivery = (name: string, received_at: number, body: string | null = null) => ({
            source: 'widgets',
            delivery_id: name,
            received_at,
            body,
        })
        await add('core/webhook_deliveries', [
            ...Array.from({ length: 250 }, (_, index) => delivery(`old-${index}`, now - 8 * DAY)),
            delivery('young', now - 5 * DAY),
            // The server was off for a week, and the job has still to run
            delivery('waiting', now - 8 * DAY, ''),
            delivery('lost', now - 31 * DAY, 'x'),
        ])
        const at = now - (now % DAY) + DAY + 3 * HOUR + 17 * 60_000
        await pruneAll(async () => {
            await server.clock.advance(at - now)
            boss = undefined
            await settleJobs(server)
        })
        const left = await find('core/webhook_deliveries', { source: { _eq: 'widgets' } })
        expect(left.map(row => row.delivery_id).sort()).toEqual(['waiting', 'young'])
    })
})

interface Query {
    limit: number
    orderBy?: unknown
    where: unknown
}

/**
 * A `db` of rules that each have more runs than stay. A test server has no way to make a delete slow or to fail it.
 * One delete of runs takes `time`, and it takes less than a full batch.
 */
function fake(ids: string[], { time = 0, failing = '', code = '' } = {}) {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const queries: Query[] = []
    const pruned: string[] = []
    const rows = (total: number) =>
        Array.from({ length: total }, (_, index) => ({ id: `${index}` }))
    let rule = ''
    const tx = {
        async find(collection: string, query: Query) {
            if (collection === 'core/webhook_deliveries') {
                if (failing === 'deliveries') throw new Error('no deliveries')
                return []
            }
            rule = JSON.stringify(query.where).match(/"_eq":"(r\d+)"/)?.[1] ?? ''
            if (rule === failing) throw Object.assign(new Error('no runs'), code && { code })
            queries.push(query)
            return rows(query.limit === 200 ? 200 : 60)
        },
        async batch() {
            now += time
            pruned.push(rule)
        },
    }
    const db = {
        // For the ids of the rules, and for the numbers of their runs
        aggregate: async () =>
            ids.map(id => ({ group: [id], values: { count: ids.length, runs: 260 } })),
        transaction: (work: (handle: typeof tx) => unknown) => work(tx),
    }
    const server = { jobs: { enqueue: vi.fn() }, log: { error: vi.fn() } }
    const run = (payload: PrunePayload = {}) =>
        prune(payload, ...([db, server] as unknown as [never, never]))
    return { run, server, pruned, queries }
}

describe('the runs of one rule', () => {
    test('are read in the order of the index', async () => {
        const { run, queries } = fake(['r1'])
        await run()
        expect(queries.find(query => query.limit === 100)?.orderBy).toEqual([
            { field: 'fired_at', direction: 'asc' },
        ])
        vi.restoreAllMocks()
    })
})

describe('an error in the prune', () => {
    test('of one rule does not stop the rules after it', async () => {
        const { run, server, pruned } = fake(['r1', 'r2', 'r3'], { failing: 'r2' })
        await run()
        expect(pruned).toEqual(['r1', 'r3'])
        expect(server.log.error).toHaveBeenCalledWith('automation.prune', expect.any(String), {
            ruleId: 'r2',
            error: 'Error: no runs',
        })
        vi.restoreAllMocks()
    })

    test('of the deliveries does not stop the prune of the runs', async () => {
        const { run, server, pruned } = fake(['r1'], { failing: 'deliveries' })
        await run()
        expect(pruned).toEqual(['r1'])
        expect(server.log.error).toHaveBeenCalledWith('automation.prune', expect.any(String), {
            error: 'Error: no deliveries',
        })
        vi.restoreAllMocks()
    })
})

describe('a delete that passes a limit of time', () => {
    const slow = { failing: 'r2', code: 'transaction_closed' }

    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('gets a next round with a wait and smaller parts, and the rounds have an end', async () => {
        const { run, server, queries } = fake(['r1', 'r2'], slow)
        const sizes: number[] = []
        let payload: PrunePayload = {}
        for (const [round, delay] of ROUND_WAITS.entries()) {
            await run(payload)
            payload = { round: round + 1 }
            expect(server.jobs.enqueue).toHaveBeenLastCalledWith('automation-prune', payload, {
                delay,
            })
            sizes.push(queries.at(-1)?.limit ?? 0)
        }
        expect(server.jobs.enqueue).toHaveBeenCalledTimes(ROUND_WAITS.length)
        expect(sizes).toEqual([100, 25, 6, 1])
        // The job of the next day is the last net
        await run(payload)
        expect(server.jobs.enqueue).toHaveBeenCalledTimes(ROUND_WAITS.length)
    })

    test('is not lost when the rest of the round goes on in a next job', async () => {
        const { run, server } = fake(['r1', 'r2', 'r3', 'r4'], { ...slow, time: 3_000 })
        await run()
        const next = { afterRule: 'r3', hasLeft: true }
        expect(server.jobs.enqueue).toHaveBeenCalledExactlyOnceWith('automation-prune', next)
    })

    test('is not another error, which a next round would give again', async () => {
        const { run, server } = fake(['r1', 'r2'], { failing: 'r2' })
        await run()
        expect(server.jobs.enqueue).not.toHaveBeenCalled()
    })
})

describe('the time of a job', () => {
    test('counts also the rules that have no full batch', async () => {
        const ids = Array.from({ length: 100 }, (_, index) => `r${index}`)
        const { run, server, pruned } = fake(ids, { time: 3_000 })
        await run()
        expect(pruned).toEqual(['r0', 'r1'])
        expect(server.jobs.enqueue).toHaveBeenCalledWith('automation-prune', { afterRule: 'r1' })
        vi.restoreAllMocks()
    })

    // Else the rest of a rule would wait for the next day, and the log would name a wrong cause
    test('a prune that cannot make the new job fails, and passes no rule', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const batch = vi.fn(async () => {
            now += 6_000
        })
        // No old delivery, and each rule has full batches
        const find = async (collection: string, { limit }: Query) =>
            collection === 'core/webhook_deliveries'
                ? []
                : Array.from({ length: limit }, (_, index) => ({ id: `${index}` }))
        const db = {
            aggregate: async () =>
                ['r1', 'r2'].map(id => ({ group: [id], values: { count: 2, runs: 900 } })),
            transaction: (work: (tx: object) => unknown) => work({ find, batch }),
        }
        const enqueue = vi.fn().mockRejectedValue(new Error('the disk is full'))
        const server = { jobs: { enqueue }, log: { error: vi.fn() } }
        await expect(prune({}, db as never, server as never)).rejects.toThrow('the disk is full')
        expect(batch).toHaveBeenCalledTimes(1)
        expect(server.log.error).not.toHaveBeenCalled()
        vi.restoreAllMocks()
    })

    test('a prune with more to do goes on in a new job', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const enqueue = vi.fn()
        const deleted: string[] = []
        // Each transaction takes 3 s, and each find of a transaction gives a full batch
        const tx = {
            find: async () => Array.from({ length: 100 }, (_, index) => ({ id: String(index) })),
            batch: async () => {
                now += 3_000
                deleted.push('batch')
            },
        }
        const db = { transaction: (work: (handle: typeof tx) => unknown) => work(tx) }
        const server = { jobs: { enqueue }, log: { error: vi.fn() } }
        await prune({ afterRule: 'r1' }, db as never, server as never)
        expect(deleted).toHaveLength(2)
        expect(enqueue).toHaveBeenCalledWith('automation-prune', { afterRule: 'r1' })
        vi.restoreAllMocks()
    })
})
