// A run whose last attempt also failed: the log says it at once, and the history after 30 days.

import type { Db } from 'ferrobase:server'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Row } from '@ferrobase/client'
import { startServer } from '@ferrobase/client/testing'
import { fakeRuleReads } from '@tinycld/core/server/internal/automation/fake-rule-reads'
import { endLostRuns } from '@tinycld/core/server/internal/automation/lost-runs'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { startRequested } from '@tinycld/core/server/internal/automation/request-run'
import { runStep } from '@tinycld/core/server/internal/automation/run-step'
import { testClients } from '@tinycld/core/server/internal/schema-client'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    settleJobs,
    startWithJobs,
    type TestServer,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'

const LOST = 'The server could not finish this run.'

describe('the job of each day', () => {
    // No client writes a run
    const PROBE = `
import { jobs, kv, rpc } from 'ferrobase:server'
import { startChain } from '@tinycld/core/server/internal/automation/chain-order'

// In a job, which runs again when a busy server passes the limit of a write
jobs.define('probe-rows', async ({ payload: { collection, records }, db }) => {
    for (let start = 0; start < records.length; start += 25) {
        const batch = records.slice(start, start + 25)
        await db.batch(batch.map(record => ({ create: collection, record })))
    }
})

rpc.define('core.probeRuns', async ({ op, name, payload, collection, runIds, prior }, { admin }) => {
    if (op === 'job') return jobs.enqueue(name, payload)
    // As the dispatch job of a next part does
    if (op === 'hold') {
        await admin.db.transaction(() => startChain(runIds, prior, { jobs, kv }))
        return null
    }
    return admin.db.find(collection, { limit: 1000 })
})
`
    const DAY = 24 * 3_600_000
    let app: ScratchApp
    let server: TestServer
    let clients: ReturnType<typeof testClients>

    beforeAll(async () => {
        app = makeScratchApp({})
        addPage(app)
        const entry = join(app.dir, 'packages/core/server/index.ts')
        writeFileSync(entry, `${readFileSync(entry, 'utf8')}import './probe'\n`)
        writeFileSync(join(app.dir, 'packages/core/server/probe.ts'), PROBE)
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

    const id = (kind: number, index: number) =>
        `0000000000${kind}${String(index).padStart(15, '0')}`

    test('ends each run that is open for more than 30 days, and no other one', async () => {
        const boss = await clients.signIn('owner')
        const probe = (args: Row) => boss.connection.call('core.probeRuns', args)
        const job = async (name: string, payload: Row) => {
            await probe({ op: 'job', name, payload })
            await settleJobs(server)
        }
        // More than a page of rules
        const rules = Array.from({ length: 130 }, (_, index) => ({
            id: id(1, index),
            name: 'rule',
            scope: 'org',
            owner: boss.id,
            trigger_ref: 'core:manual',
            conditions: { match: 'all', groups: [] },
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'Time' } }],
        }))
        await job('probe-rows', { collection: 'core/rules', records: rules })
        const now = await server.clock.advance(0)
        const plan = { trigger: 'core:manual', actions: [] }
        const run = (index: number, rule: number, values: Row) => ({
            id: id(2, index),
            rule: id(1, rule),
            results: [],
            run_plan: plan,
            ...values,
        })
        const lost = Array.from({ length: 120 }, (_, index) =>
            run(index, index === 0 ? 129 : 5, { fired_at: now - 31 * DAY })
        )
        const others = [
            // A server that was off for weeks still has the job of this run
            run(500, 5, { fired_at: now - 29 * DAY }),
            run(501, 5, { fired_at: now - 31 * DAY, finished_at: now - 31 * DAY, run_plan: null }),
        ]
        await job('probe-rows', { collection: 'core/rule_runs', records: [...lost, ...others] })

        await job('automation-lost-runs', {})

        const runs = (await probe({ op: 'find', collection: 'core/rule_runs' })) as Row[]
        const ended = runs.filter(({ error }) => error === LOST)
        expect(ended.map(row => row.id).sort()).toEqual(lost.map(row => row.id))
        for (const row of ended) {
            expect(row).toMatchObject({ run_plan: null, finished_at: expect.any(Number) })
        }
        expect(runs.find(row => row.id === id(2, 500))).toMatchObject({
            finished_at: null,
            error: null,
            run_plan: plan,
        })
        // The stop of a server is no failure of the rule
        const stored = (await probe({ op: 'find', collection: 'core/rules' })) as Row[]
        expect(stored.filter(({ failed_runs }) => Number(failed_runs) > 0)).toEqual([])
    })

    test('starts the next part of an event when the job of the chain before it is gone', async () => {
        const boss = await clients.signIn('owner')
        const probe = (args: Row) => boss.connection.call('core.probeRuns', args)
        const job = async (name: string, payload: Row) => {
            await probe({ op: 'job', name, payload })
            await settleJobs(server)
        }
        const actions = [{ uid: 'a', ref: 'core:notify', params: { title: 'Time' } }]
        const rule = {
            id: id(3, 0),
            name: 'rule',
            scope: 'org',
            owner: boss.id,
            trigger_ref: 'core:manual',
            conditions: { match: 'all', groups: [] },
            actions,
        }
        await job('probe-rows', { collection: 'core/rules', records: [rule] })
        const now = await server.clock.advance(0)
        const plan = {
            trigger: 'core:manual',
            owner: boss.id,
            depth: 0,
            evenIfOff: false,
            actions,
            fields: null,
        }
        // Two runs of a chain that no job has any more, and two of the next part, which waits for them
        const records = [0, 1, 2, 3].map(index => ({
            id: id(4, index),
            rule: rule.id,
            results: [],
            run_plan: plan,
            fired_at: now - 31 * DAY,
        }))
        await job('probe-rows', { collection: 'core/rule_runs', records })
        await probe({ op: 'hold', runIds: [id(4, 2), id(4, 3)], prior: id(4, 1) })

        await job('automation-lost-runs', {})

        const runs = (await probe({ op: 'find', collection: 'core/rule_runs' })) as Row[]
        const ofRule = runs
            .filter(run => run.rule === rule.id)
            .sort((a, b) => String(a.id).localeCompare(String(b.id)))
        const notified = { error: null, results: [{ ref: 'core:notify', status: 'ok' }] }
        const lost = { error: LOST, results: [] }
        expect(ofRule).toMatchObject([lost, lost, notified, notified])
        expect(ofRule.filter(run => run.finished_at === null)).toEqual([])
    })
})

/** The two aggregates of `idPagesOf`: the number of the rules, and their ids. */
function idsOfRules(rules: readonly string[]) {
    interface Aggregate {
        where: { _and: readonly [{ id: { _gt: string } }, ...unknown[]] }
        groupBy?: readonly string[]
    }
    return async (_collection: string, { where, groupBy }: Aggregate) => {
        const found = rules.filter(id => id > where._and[0].id._gt)
        if (groupBy === undefined) return [{ values: { count: found.length } }]
        return found.map(id => ({ group: [id] }))
    }
}

describe('the time of the job', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('a job with more to do goes on in a new one', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        // Those of `p` are done
        const rules = ['p', 'r'].flatMap(name =>
            Array.from({ length: 100 }, (_, index) => `${name}${String(index).padStart(3, '0')}`)
        )
        const db = {
            aggregate: idsOfRules(rules),
            async transaction(work: (tx: object) => unknown, { key }: { key: string }) {
                // As the server, which refuses another key
                expect(key).toMatch(/^[\w-]{16,64}$/)
                now += 6_000
                return work({ aggregate: async () => [{ values: { count: 0 } }], update: vi.fn() })
            },
        }
        const server = { jobs: { enqueue: vi.fn() }, log: { warn: vi.fn() } }
        await endLostRuns({ afterRule: 'q000' }, 1, ...([db, server] as unknown as [never, never]))
        expect(server.jobs.enqueue).toHaveBeenCalledExactlyOnceWith('automation-lost-runs', {
            afterRule: 'r099',
        })
    })
})

describe('a job that runs again', () => {
    /** With ids as long as the real ones: a key has at most 64 characters. */
    const idOf = (index: number) => `R${String(index).padStart(25, '0')}`

    // The stored answer of the first page must not be the one of a page that has another rule
    test('looks at the runs of a rule that a delete moved to an earlier page', async () => {
        // The job starts after the first rule. The next 100 are a page, and the last rule is alone on the second one
        const rules = Array.from({ length: 102 }, (_, index) => idOf(index))
        const answers = new Map<string, unknown>()
        const asked = new Set<string>()
        const stop = Promise.withResolvers<void>()
        let hasStopped = false
        interface Runs {
            where: { rule: { _in: string[] } }
        }
        const db = {
            aggregate: idsOfRules(rules),
            async transaction(work: (tx: object) => unknown, { key }: { key: string }) {
                expect(key).toMatch(/^[\w-]{16,64}$/)
                if (answers.has(key)) return answers.get(key)
                if (answers.size === 1 && !hasStopped) {
                    hasStopped = true
                    stop.resolve()
                    return new Promise(() => {})
                }
                const answer = await work({
                    async aggregate(_collection: string, { where }: Runs) {
                        for (const id of where.rule._in) asked.add(id)
                        return [{ values: { count: 0 } }]
                    },
                })
                answers.set(key, answer)
                return answer
            },
        }
        const server = {
            jobs: { enqueue: vi.fn() },
            kv: { delete: vi.fn() },
            log: { error: vi.fn() },
        }
        const run = () =>
            endLostRuns({ afterRule: idOf(0) }, 1, ...([db, server] as unknown as [never, never]))
        void run()
        await stop.promise
        expect(asked).not.toContain(idOf(101))
        rules.splice(1, 1)
        await run()
        expect(asked).toContain(idOf(101))
        expect(server.log.error).not.toHaveBeenCalled()
    })
})

describe('an error of the job of each day', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    /**
     * The first query of `datedPartsOf`. A range of ids must not be in it: with it, SQLite reads each run of the table,
     * also the young ones and their large texts, and not the index of the rule and the date.
     */
    interface Query {
        groupBy?: readonly string[]
        where: {
            rule: { _in: string[] }
            fired_at: { _lt: number }
            id?: { _nin: string[] }
            _and?: undefined
        }
    }

    /**
     * Two pages of rules. The first rule has `total` open runs, and the last one has one. A transaction ends `fits` runs
     * at most, and never the run `bad`. `each` is its time.
     */
    function fake({ total = 1, fits = 1000, bad = '', each = 0 }) {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const nameOf = (index: number) => `r${String(index).padStart(3, '0')}`
        const rules = Array.from({ length: 101 }, (_, index) => nameOf(index))
        const open = new Map<string, string>([['last', 'r100']])
        for (let index = 0; index < total; index++) open.set(`run-${index}`, 'r000')
        const ended: string[] = []
        const enqueued: object[] = []
        const db = {
            aggregate: idsOfRules(rules),
            async transaction(work: (tx: object) => unknown, { key }: { key: string }) {
                expect(key).toMatch(/^[\w-]{16,64}$/)
                now += each
                const written: string[] = []
                const answer = await work({
                    async aggregate(_collection: string, { where, groupBy }: Query) {
                        expect(where._and).toBeUndefined()
                        const { rule: rules, id: left } = where
                        const found = [...open]
                            .filter(([, rule]) => rules._in.includes(rule))
                            .filter(([id]) => !ended.includes(id) && !left?._nin.includes(id))
                        if (groupBy === undefined) return [{ values: { count: found.length } }]
                        return found.map(([id], index) => ({ group: [index, id] }))
                    },
                    async update(_collection: string, id: string) {
                        written.push(id)
                        if (id === bad || written.length > fits) throw new Error('too slow')
                    },
                })
                ended.push(...written)
                return answer
            },
        }
        const log = { warn: vi.fn(), error: vi.fn() }
        const enqueue = async (_name: string, payload: object) => enqueued.push(payload)
        // No chain waits for these runs
        const kv = { get: async () => null, set: vi.fn(), delete: vi.fn() }
        const server = { jobs: { enqueue }, log, kv }
        const run = (payload: object = {}, attempt = 1) =>
            endLostRuns(payload, attempt, ...([db, server] as unknown as [never, never]))
        return { run, ended, enqueued, log, open, kv }
    }

    // A job whose memory is full can end with no error that code can catch
    test.each([
        { attempt: 1, payload: {}, runs: 50 },
        { attempt: 2, payload: {}, runs: 12 },
        { attempt: 3, payload: {}, runs: 3 },
        { attempt: 5, payload: {}, runs: 1 },
        // The job before it had smaller parts already
        { attempt: 1, payload: { size: 12 }, runs: 12 },
        { attempt: 2, payload: { size: 12 }, runs: 3 },
    ])('attempt $attempt with $payload starts with a part of $runs runs', async given => {
        const { run, ended, log, open } = fake({ total: 60 })
        await run(given.payload, given.attempt)
        expect(log.warn.mock.calls[0]?.[2]).toEqual({ runs: given.runs })
        expect(ended.sort()).toEqual([...open.keys()].sort())
    })

    test('says that the work of the day has its end only when no run is left', async () => {
        const good = fake({ total: 3 })
        await good.run()
        expect(good.kv.delete).toHaveBeenCalledExactlyOnceWith('automation.daily-work:lost-runs')
        const bad = fake({ total: 3, bad: 'run-0', each: 6_000 })
        await bad.run()
        while (bad.enqueued.length > 0) await bad.run(bad.enqueued.shift())
        expect(bad.kv.delete).not.toHaveBeenCalled()
    })

    test('makes the parts smaller, so that all runs end', async () => {
        const { run, ended, log, open } = fake({ total: 120, fits: 10 })
        await run()
        expect(ended.sort()).toEqual([...open.keys()].sort())
        expect(log.error).not.toHaveBeenCalled()
    })

    test('leaves only the run that has it, and the rules after it go on', async () => {
        const { run, ended, log, open } = fake({ total: 60, bad: 'run-7' })
        await run()
        expect(ended.sort()).toEqual([...open.keys()].filter(id => id !== 'run-7').sort())
        expect(log.error).toHaveBeenCalledExactlyOnceWith(
            'automation.lost_runs',
            expect.any(String),
            { runId: 'run-7', error: 'Error' }
        )
    })

    test('goes on in the next jobs with what it knows', async () => {
        const { run, ended, enqueued, open } = fake({ total: 3, bad: 'run-0', each: 6_000 })
        await run()
        for (let jobs = 0; enqueued.length > 0; jobs++) {
            expect(jobs).toBeLessThan(20)
            await run(enqueued.shift())
        }
        expect(ended.sort()).toEqual([...open.keys()].filter(id => id !== 'run-0').sort())
    })
})

describe('when the last attempt cannot write the end of a run', () => {
    const RUN = {
        id: 'run',
        rule: 'rule',
        results: [],
        finished_at: null,
        run_plan: null as object | null,
    }
    const RULE = { id: 'rule', name: 'A', scope: 'org', owner: 'ada', enabled: true }

    function broken(run: typeof RUN) {
        const get = async (collection: string) => (collection === 'core/rules' ? RULE : run)
        const reads = fakeRuleReads(
            () => [RULE],
            () => [{ id: RULE.owner, role: 'admin' }]
        )
        const transaction = () => Promise.reject(new Error('the disk is full'))
        const log = { warn: vi.fn(), error: vi.fn() }
        const db = { ...reads, get, transaction } as unknown as Db
        const kv = { set: transaction }
        const server = { log, kv, checkOffRule: vi.fn() }
        return { db, log, server: server as unknown as EngineServer & typeof server }
    }

    test('the log has the ids of the run and of its action', async () => {
        const plan = {
            trigger: 'core:manual',
            owner: 'ada',
            depth: 0,
            evenIfOff: false,
            actions: [{ uid: 'a', ref: 'core:notify', params: { title: 'a secret' } }],
            fields: null,
        }
        const { db, log, server } = broken({ ...RUN, run_plan: plan })
        const step = runStep({ runIds: ['run'], action: 0 }, 5, db, server)
        await expect(step).rejects.toThrow('the disk is full')
        expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.step', expect.any(String), {
            ruleId: 'rule',
            runId: 'run',
            action: 'core:notify',
        })
    })

    test('the log has the ids of a run that did not start', async () => {
        const { db, log, server } = broken(RUN)
        const start = startRequested({ runId: 'run', depth: 0, evenIfOff: false }, 5, db, server)
        await expect(start).rejects.toThrow('the disk is full')
        expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.start', expect.any(String), {
            ruleId: 'rule',
            runId: 'run',
        })
    })
})
