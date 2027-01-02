import type { Db } from 'ferrobase:server'
import type { TriggerParts } from '@tinycld/core/server/automation/registry'
import { fakeRuleReads } from '@tinycld/core/server/internal/automation/fake-rule-reads'
import {
    type EngineServer,
    type EventChange,
    eventsOf,
    rowsText,
} from '@tinycld/core/server/internal/automation/on-changes'
import { MAX_RUNS } from '@tinycld/core/server/internal/automation/runs'
import { afterEach, describe, expect, test, vi } from 'vitest'

const RULE = {
    id: 'r',
    scope: 'org',
    owner: 'u',
    enabled: true,
    trigger_ref: 'stub:card-added',
    actions: [],
}
const STOPPED = 'the server stopped'

/** The part of a payload that has the events. They have the operation and the fields of the first one. */
function eventsIn(events: readonly EventChange[]) {
    const { operation = 'create', snapshot = null } = events[0] ?? {}
    const facts = { collection: 'stub/cards', operation, keys: Object.keys(snapshot ?? {}) }
    return { facts, changes: rowsText(events, facts) }
}

/** The jobs with a trigger on a collection that has no rows, and one rule or those that the test gives. */
async function prepare(
    parts: TriggerParts = {},
    stored: object | null = null,
    rules: readonly { owner: string }[] = [RULE],
    ofRun: object = {}
) {
    vi.resetModules()
    const registry = await import('@tinycld/core/server/automation/registry')
    const { dispatch } = await import('@tinycld/core/server/internal/automation/dispatch')
    const { startRequested } = await import('@tinycld/core/server/internal/automation/request-run')
    registry.provideAutomation(
        'stub',
        {
            triggers: [
                { id: 'card-added', label: 'Added', collection: 'stub/cards', on: 'create' },
            ],
        },
        {
            server: {
                hooks: { beforeCommit: vi.fn(), after: vi.fn() },
                db: { get: async () => stored, as: () => ({ get: async () => stored }) },
                rpc: { define: vi.fn() },
            } as never,
            schema: {
                'stub/cards': {
                    fields: {
                        title: { type: 'text' },
                        board: { type: 'text', hasReadRule: true },
                        color: { type: 'text', hasReadRule: true },
                    },
                },
            },
            triggers: { 'card-added': parts },
        }
    )
    const run = { id: 'run', rule: 'r', collection: 'stub/cards', record_id: 'c', ...ofRun }
    // At each read, because a test can change the list
    const known = () => rules.map(rule => ({ ...RULE, ...rule }))
    const update = vi.fn()
    const create = vi.fn(async (_collection: string, _values: object) => run)
    const tx = {
        async get(collection: string, id: string) {
            if (collection === 'core/rules') return known().find(rule => rule.id === id) ?? RULE
            return { ...run, finished_at: null, run_plan: null }
        },
        ...fakeRuleReads(known, () => rules.map(({ owner }) => ({ id: owner, role: 'admin' }))),
        create,
        update,
    }
    /**
     * The database of one job, for all its attempts: a transaction whose key has an answer does not run again. The
     * server can stop before or after the transaction that writes the runs.
     */
    const databaseOfJob = () => {
        const answers = new Map<string, unknown>()
        const stop: { at: 'before' | 'after' | null } = { at: null }
        const transaction = async (
            body: (given: typeof tx) => unknown,
            { key }: { key?: string } = {}
        ) => {
            if (key !== undefined && answers.has(key)) return answers.get(key)
            const stopAt = key?.startsWith('runs-of-change') ? stop.at : null
            if (stopAt === 'before') throw new Error(STOPPED)
            const answer = await body(tx)
            if (key !== undefined) answers.set(key, answer)
            if (stopAt === 'after') throw new Error(STOPPED)
            return answer
        }
        return { db: { ...tx, transaction } as unknown as Db, stop }
    }
    const log = { warn: vi.fn(), error: vi.fn() }
    // Here each chain has ended, so the chain of a next part does not wait
    const kv = { get: async () => null, set: vi.fn() }
    const engine = { log, kv, jobs: { enqueue: vi.fn() } } as unknown as EngineServer
    const server = { ...engine, checkOffRule: vi.fn() }
    const { db } = databaseOfJob()
    return { dispatch, startRequested, databaseOfJob, db, server, log, update, create }
}

test('a large change whose record is gone before the job gives a warning', async () => {
    const { dispatch, db, server, log } = await prepare()
    const change = {
        id: 'c',
        collection: 'stub/cards',
        operation: 'create' as const,
        snapshot: null,
        changed: [],
    }
    const base = { triggerRef: 'stub:card-added', depth: 0, sourceRule: null }
    const payload = { ...base, ...eventsIn([change]) }
    await dispatch(payload, 1, db, server)
    expect(log.warn).toHaveBeenCalledExactlyOnceWith('automation.dispatch', expect.any(String), {
        trigger: 'stub:card-added',
        record: 'c',
        after: null,
    })
})

test('the warning says where the rules stopped when the record goes between two parts', async () => {
    const { dispatch, db, server, log, create } = await prepare()
    const after = { scope: 'personal' as const, owner: 'ada' }
    const change = {
        id: 'c',
        collection: 'stub/cards',
        operation: 'update' as const,
        snapshot: null,
        changed: ['title'],
        after,
    }
    const base = { triggerRef: 'stub:card-added', depth: 0, sourceRule: null }
    const payload = { ...base, ...eventsIn([change]) }
    await dispatch(payload, 1, db, server)
    expect(create).not.toHaveBeenCalled()
    expect(server.jobs.enqueue).not.toHaveBeenCalled()
    expect(log.warn).toHaveBeenCalledExactlyOnceWith('automation.dispatch', expect.any(String), {
        trigger: 'stub:card-added',
        record: 'c',
        after,
    })
})

test('`owners` gets the fields of the event, and no other field of the row', async () => {
    const owners = vi.fn(() => [])
    const stored = { id: 'c', title: 'now', board: 'b2', color: 'red' }
    const { dispatch, db, server } = await prepare({ owners, ownerFields: ['board'] }, stored)
    const change = {
        id: 'c',
        collection: 'stub/cards',
        operation: 'create' as const,
        snapshot: { title: 'then', board: 'b1' },
        changed: [],
    }
    const base = { triggerRef: 'stub:card-added', depth: 0, sourceRule: null }
    const payload = { ...base, ...eventsIn([change]) }
    await dispatch(payload, 1, db, server)
    expect(owners).toHaveBeenCalledExactlyOnceWith(
        { id: 'c', title: 'then', board: 'b1' },
        expect.anything()
    )
})

test('a dispatch of many changes makes jobs of 50', async () => {
    const accepts = vi.fn(() => false)
    const { dispatch, db, server } = await prepare({ accepts }, { id: 'c' })
    const changes = Array.from({ length: 120 }, (_, index) => ({
        id: `c${index}`,
        collection: 'stub/cards',
        operation: 'create' as const,
        snapshot: { title: 'a' },
        changed: [],
    }))
    const payload = { triggerRef: 'stub:card-added', depth: 2, sourceRule: 'other' }
    await dispatch({ ...payload, ...eventsIn(changes) }, 1, db, server)
    expect(accepts).not.toHaveBeenCalled()
    expect(vi.mocked(server.jobs.enqueue).mock.calls).toEqual(
        [0, 50, 100].map(start => [
            'automation-dispatch',
            { ...payload, ...eventsIn(changes.slice(start, start + 50)) },
        ])
    )
})

describe('a rule and the time of an event', () => {
    const change = {
        id: 'c',
        collection: 'stub/cards',
        operation: 'create' as const,
        snapshot: { title: 'a' },
        changed: [],
    }
    const base = { triggerRef: 'stub:card-added', depth: 0, sourceRule: null }

    async function runsWith(enabled_at: number | null, at?: number) {
        const rule = { ...RULE, enabled_at }
        const { dispatch, db, server, create } = await prepare({}, { id: 'c' }, [rule])
        await dispatch({ ...base, ...eventsIn([change]), at }, 1, db, server)
        return create.mock.calls.length
    }

    test.each([
        { name: 'an older rule runs', enabledAt: 999, at: 1_000, runs: 1 },
        { name: 'a rule of the same time runs', enabledAt: 1_000, at: 1_000, runs: 1 },
        { name: 'a younger rule does not', enabledAt: 1_001, at: 1_000, runs: 0 },
        { name: 'a rule with no time runs', enabledAt: null, at: 1_000, runs: 1 },
        { name: 'an event with no time is for each rule', enabledAt: 1_001, runs: 1 },
    ])('$name', async ({ enabledAt, at, runs }) => {
        expect(await runsWith(enabledAt, at)).toBe(runs)
    })

    test('each next job has the time of the event', async () => {
        const { dispatch, db, server } = await prepare({}, { id: 'c' })
        const changes = Array.from({ length: 60 }, (_, index) => ({ ...change, id: `c${index}` }))
        await dispatch({ ...base, ...eventsIn(changes), at: 1_000 }, 1, db, server)
        expect(vi.mocked(server.jobs.enqueue).mock.calls).toMatchObject([
            ['automation-dispatch', { at: 1_000 }],
            ['automation-dispatch', { at: 1_000 }],
        ])
    })
})

describe('a dispatch with no more time', () => {
    const changes = ['c0', 'c1', 'c2', 'c3', 'c4'].map(id => ({
        id,
        collection: 'stub/cards',
        operation: 'create' as const,
        snapshot: { title: 'a' },
        changed: [],
    }))
    const base = { triggerRef: 'stub:card-added', depth: 2, sourceRule: 'other' }
    const payload = { ...base, ...eventsIn(changes) }

    /** One change takes `time.each`. */
    async function start(failing = '') {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const time = { each: 3_000 }
        const seen: string[] = []
        const accepts = ({ id }: { id: string }) => {
            now += time.each
            seen.push(id)
            if (id === failing) throw new Error('not now')
            return false
        }
        const { dispatch, db, server } = await prepare({ accepts }, { id: 'c' })
        const { enqueue } = server.jobs
        let attempt = 0
        const run = (given = attempt + 1) => {
            attempt = given
            return dispatch(payload, attempt, db, server)
        }
        return { run, seen, time, enqueue: vi.mocked(enqueue) }
    }
    const jobOf = (given: typeof changes) => [
        'automation-dispatch',
        { ...base, ...eventsIn(given) },
    ]
    const rest = jobOf(changes.slice(2))
    const ownJob = (index: number) => jobOf(changes.slice(index, index + 1))

    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('hands the changes that it did not start to a new job', async () => {
        const { run, seen, enqueue } = await start()
        await run()
        expect(seen).toEqual(['c0', 'c1'])
        expect(enqueue.mock.calls).toEqual([rest])
    })

    test.each([0, 3_000, 6_000])('starts no change twice when it runs again: %i ms', async each => {
        const { run, seen, time, enqueue } = await start('c0')
        await expect(run()).rejects.toThrow('not now')
        time.each = each
        await expect(run()).rejects.toThrow('not now')
        expect(new Set(seen)).toEqual(new Set(['c0', 'c1']))
        // The change with no runs goes on in a job of its own, also in the third attempt one time only
        await expect(run()).rejects.toThrow('not now')
        expect(enqueue.mock.calls).toEqual([rest, ownJob(1)])
    })

    test('loses no change when the first attempt runs again and is slower', async () => {
        const { run, seen, time, enqueue } = await start()
        await run()
        time.each = 6_000
        // The server ended the attempt for another job, and does not count it
        await expect(run(1)).rejects.toThrow('no more time')
        expect(seen).toEqual(['c0', 'c1', 'c0'])
        await run()
        expect(enqueue.mock.calls).toEqual([rest, ownJob(1)])
    })

    test('a new attempt does not evaluate a change whose runs are there', async () => {
        let now = 0
        let end = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const seen: string[] = []
        const slow: Record<string, number> = { c0: 4_900, c1: 5_200 }
        const accepts = ({ id }: { id: string }) => {
            seen.push(id)
            now += slow[id] ?? 0
            // As the server, which ends a job after 10 s
            if (now >= end) throw new Error('the job took too long')
            return true
        }
        const { dispatch, db, server, create } = await prepare({ accepts }, { id: 'c' })
        const two = { ...payload, ...eventsIn(changes.slice(0, 2)) }
        const run = (attempt: number) => {
            end = now + 10_000
            return dispatch(two, attempt, db, server)
        }
        await expect(run(1)).rejects.toThrow('the job took too long')
        expect(seen).toEqual(['c0', 'c1'])
        await run(2)
        expect(seen).toEqual(['c0', 'c1', 'c1'])
        expect(create.mock.calls.map(([, values]) => values)).toMatchObject([
            { record_id: 'c0' },
            { record_id: 'c1' },
        ])
    })

    test('fails when the new job cannot be made', async () => {
        const { run, enqueue } = await start()
        enqueue.mockRejectedValueOnce(new Error('the disk is full'))
        await expect(run()).rejects.toThrow('the disk is full')
        enqueue.mockClear()
        await run()
        // This attempt keeps the change with which it found that the package works
        expect(enqueue.mock.calls).toEqual([0, 2, 3, 4].map(ownJob))
    })
})

describe('a change with many rules', () => {
    type TestRule = ReturnType<typeof ofOrg>
    const ruleOf = (id: string, values: object) => ({
        ...RULE,
        id,
        position: 0,
        stop_processing: false,
        trigger_config: { form: id },
        actions: [{ uid: 'a', ref: 'stub:act', params: {} }],
        ...values,
    })
    const ofOrg = (id: string, values: object = {}) => ruleOf(id, { scope: 'org', ...values })
    const of = (owner: string, id: string, values: object = {}) =>
        ruleOf(id, { scope: 'personal', owner, ...values })
    const idsOf = (rules: readonly TestRule[]) => rules.map(({ id }) => id)
    const many = <T>(count: number, make: (name: string) => T) =>
        Array.from({ length: count }, (_, index) => make(String(index).padStart(3, '0')))

    const change = (id: string) => ({
        id,
        collection: 'stub/cards',
        operation: 'create' as const,
        snapshot: { title: 'then' },
        changed: [],
    })
    const base = { triggerRef: 'stub:card-added', depth: 2, sourceRule: 'other' }

    /** Each rule takes `time.each`. A rule of `silent` has no run. */
    async function start(rules: TestRule[], silent: readonly string[] = [], changes = ['c0']) {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const time = { each: 1_000 }
        const parts: TriggerParts = {
            owners: () => rules.map(({ owner }) => owner),
            wantsRule({ form = '' }) {
                now += time.each
                return !silent.includes(form)
            },
        }
        const stored = { id: 'c', title: 'now' }
        const { dispatch, databaseOfJob, server, create } = await prepare(parts, stored, rules)
        const payload = { ...base, ...eventsIn(changes.map(change)) }
        const waiting = [payload]
        vi.mocked(server.jobs.enqueue).mockImplementation(async (name, next) => {
            if (name === 'automation-dispatch') waiting.push(next as typeof payload)
            return 'a job'
        })

        /**
         * Runs the next job to its end. The server stops at each of `stops` in one attempt, and `speeds` has the time
         * of a rule in each attempt. It gives the runs of the job.
         */
        async function runJob(stops: ('before' | 'after')[] = [], speeds: number[] = []) {
            const next = waiting.shift()
            if (next === undefined) throw new Error('no job waits')
            const { db, stop } = databaseOfJob()
            const before = create.mock.calls.length
            for (const [index, at] of [...stops, null].entries()) {
                stop.at = at
                time.each = speeds[index] ?? time.each
                const began = now
                const attempt = dispatch(next, index + 1, db, server)
                if (at === null) await attempt
                else await expect(attempt).rejects.toThrow(STOPPED)
                // The server ends a job at this time, and it would write no run
                expect(now - began).toBeLessThan(10_000)
            }
            return create.mock.calls
                .slice(before)
                .map(([, values]) => values as { rule: string; record_id: string })
        }
        async function runAll() {
            const jobs: string[][] = []
            while (waiting.length > 0) jobs.push((await runJob()).map(({ rule }) => rule))
            return jobs
        }
        return { runJob, runAll, waiting, time }
    }

    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('goes on in new jobs, and a person is never in two of them', async () => {
        const persons = many(9, name => [
            of(name, `${name}-b`, { position: 1 }),
            of(name, `${name}-a`, { position: 1 }),
            of(name, `${name}-c`),
        ])
        const org = [ofOrg('z'), ofOrg('y', { position: 1 }), ofOrg('x', { position: 1 })]
        const { runAll } = await start([...persons.flat(), ...org].reverse())
        const jobs = await runAll()
        const inOrder = persons.flatMap(([b, a, c]) => [c, a, b].map(rule => rule?.id))
        expect(jobs.flat()).toEqual(['z', 'x', 'y', ...inOrder])
        expect(jobs.length).toBeGreaterThan(3)
        const jobsOf = (name: string) =>
            jobs.filter(ids => ids.some(id => id.startsWith(`${name}-`)))
        for (const name of many(9, name => name)) expect(jobsOf(name), name).toHaveLength(1)
    })

    test('gives the next job this change only, with its values at the event', async () => {
        const rules = many(7, name => of(name, `rule-${name}`))
        const { runJob, waiting } = await start(rules, [], ['c0', 'c1'])
        await runJob()
        expect(waiting).toEqual([
            {
                ...base,
                ...eventsIn([
                    { ...change('c0'), after: { scope: 'personal', owner: '004' }, prior: 'run' },
                ]),
            },
            { ...base, ...eventsIn([change('c1')]) },
        ])
    })

    test('gives the next job the fields that an update changed', async () => {
        const { runJob, waiting } = await start(many(7, name => of(name, `rule-${name}`)))
        const event = { ...change('c0'), operation: 'update' as const, changed: ['title', 'color'] }
        waiting[0] = { ...base, ...eventsIn([event]) }
        await runJob()
        expect(waiting.map(eventsOf)).toEqual([
            [{ ...event, after: { scope: 'personal', owner: '004' }, prior: 'run' }],
        ])
    })

    // The first attempt is as fast as in the other tests. The others are slower or faster
    test.each([
        { stops: ['before'], speeds: [1_000, 0] },
        { stops: ['before'], speeds: [1_000, 3_000] },
        { stops: ['before'], speeds: [0, 1_000] },
        { stops: ['after'], speeds: [1_000, 0] },
        { stops: ['after'], speeds: [1_000, 3_000] },
        { stops: ['after'], speeds: [400, 3_000] },
        { stops: ['before', 'after'], speeds: [400, 3_000, 0] },
    ] as const)('has each run one time after a stop: %j', async ({ stops, speeds }) => {
        const rules = [ofOrg('a'), ofOrg('b'), ...many(9, name => of(name, `rule-${name}`))]
        const { runJob, waiting } = await start(rules, [], ['c0', 'c1', 'c2'])
        const runs: string[] = []
        while (waiting.length > 0) {
            const ofJob = await runJob([...stops], [...speeds])
            runs.push(...ofJob.map(({ rule, record_id }) => `${record_id} ${rule}`))
        }
        const expected = ['c0', 'c1', 'c2'].flatMap(id => idsOf(rules).map(rule => `${id} ${rule}`))
        expect(runs.sort()).toEqual(expected.sort())
    })

    test('ends at a rule of the organization that stops, in each part', async () => {
        const org = (stopAt: number) =>
            many(8, name => ofOrg(name, { stop_processing: Number(name) === stopAt }))
        const personal = of('ada', 'mine')
        const inSecond = await start([...org(6), personal])
        expect(await inSecond.runAll()).toEqual([
            ['000', '001', '002', '003', '004'],
            ['005', '006'],
        ])
        const inFirst = await start([...org(4), personal])
        expect(await inFirst.runAll()).toEqual([['000', '001', '002', '003', '004']])
    })

    test('goes on after a person whose rule stops the others of this person', async () => {
        const rules = [
            ...many(4, name => ofOrg(name)),
            of('ada', 'ada-1', { stop_processing: true }),
            of('ada', 'ada-2', { position: 1 }),
            of('eve', 'eve-1'),
        ]
        const { runAll } = await start(rules)
        expect(await runAll()).toEqual([['000', '001', '002', '003', 'ada-1'], ['eve-1']])
    })

    test(`writes at most ${MAX_RUNS} runs in one transaction, but never cuts a person`, async () => {
        const countsOf = async (rules: TestRule[]) => {
            const { runAll, time } = await start(rules)
            time.each = 0
            return (await runAll()).map(({ length }) => length)
        }
        const org = (count: number) => many(count, name => ofOrg(name))
        const ofAda = (count: number) => many(count, name => of('ada', `ada-${name}`))
        expect(await countsOf(org(MAX_RUNS))).toEqual([MAX_RUNS])
        expect(await countsOf(org(MAX_RUNS + 1))).toEqual([MAX_RUNS, 1])
        expect(await countsOf([...org(MAX_RUNS - 1), ...ofAda(5)])).toEqual([MAX_RUNS - 1, 5])
        // A person never has more: the limit of a save, `RULES_OF_PERSON`, is not above `MAX_RUNS`
        expect(await countsOf([...ofAda(MAX_RUNS), of('eve', 'eve-1')])).toEqual([MAX_RUNS, 1])
        expect(await countsOf([...org(1), ...ofAda(MAX_RUNS)])).toEqual([1, MAX_RUNS])
    })

    test('hands over the rest when no rule of the part has a run', async () => {
        const rules = many(7, name => ofOrg(name))
        const { runAll } = await start(rules, idsOf(rules.slice(0, 5)))
        expect(await runAll()).toEqual([[], ['005', '006']])
    })

    test('does not lose its place when the rules change between two jobs', async () => {
        const rules = [
            ...many(3, name => ofOrg(name)),
            ...many(6, name => of(name, `rule-${name}`)),
        ]
        const { runJob, runAll } = await start(rules)
        expect((await runJob()).map(({ rule }) => rule)).toEqual([
            ...['000', '001', '002'],
            ...['rule-000', 'rule-001'],
        ])
        // The last person of the first job and the next one have no rule now, and others have a new one
        const isGone = ({ id }: TestRule) => id === 'rule-001' || id === 'rule-002'
        rules.splice(0, rules.length, ...rules.filter(rule => !isGone(rule)))
        rules.push(of('003', 'a-new-one'), of('0025', 'between'), of('zoe', 'at-the-end'))
        expect((await runAll()).flat()).toEqual([
            ...['between', 'a-new-one', 'rule-003', 'rule-004', 'rule-005'],
            'at-the-end',
        ])

        const org = many(8, name => ofOrg(name, { position: Number(name) }))
        const ofOrgOnly = await start(org)
        expect(await ofOrgOnly.runJob()).toHaveLength(5)
        // The last rule of the first job is gone, and one that had its run has another place before it
        org.splice(4, 1)
        org.splice(0, 1, ofOrg('000', { position: 2.5 }))
        expect((await ofOrgOnly.runAll()).flat()).toEqual(['005', '006', '007'])
    })
})

test('the log gets the name and the code of an error of a package, and not its text', async () => {
    const error = Object.assign(new TypeError('the value of a record'), { code: 'bad_value' })
    const wantsRule = () => {
        throw error
    }
    const { startRequested, db, server, log } = await prepare({ wantsRule }, { id: 'c' })
    await startRequested({ runId: 'run', depth: 0, evenIfOff: false }, 1, db, server)
    expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.values', expect.any(String), {
        ruleId: 'r',
        trigger: 'stub:card-added',
        error: 'TypeError',
        code: 'bad_value',
    })
})

test('a run that cannot start ends with an error at the last attempt', async () => {
    const owners = vi.fn(() => Promise.reject(new Error('down')))
    const onRun = vi.fn()
    const { startRequested, db, server, log, update } = await prepare(
        { owners, onRun },
        { id: 'c' }
    )
    const payload = { runId: 'run', depth: 0, evenIfOff: false }
    await expect(startRequested(payload, 4, db, server)).rejects.toThrow('down')
    expect(update).not.toHaveBeenCalled()
    owners.mockClear()
    await startRequested(payload, 5, db, server)
    // Code of a package that does not end would stop this job too, and the run would stay open
    expect(owners).not.toHaveBeenCalled()
    expect(onRun).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledExactlyOnceWith(
        'core/rule_runs',
        'run',
        expect.objectContaining({
            matched: false,
            error: 'The run could not start.',
            finished_at: expect.any(Number),
        })
    )
    expect(log.error).toHaveBeenCalledTimes(1)
    // The package has the fault
    expect(update).not.toHaveBeenCalledWith('core/rules', expect.anything(), expect.anything())
})

const down = () => Promise.reject(new Error('down'))
const TOO_LATE = 'The server was too slow to run this rule. The rule did not cause this.'
const busy = () => Promise.reject(Object.assign(new Error('down'), { code: 'server_busy' }))

test.each([
    ['the write of its run', 0, TOO_LATE, {}],
    ['a read of a busy server', 0, TOO_LATE, { accepts: busy }],
    ['a function of the package', 0, 'The run could not start.', { accepts: down }],
])('a run that cannot start because of %s counts %i for the rule', async (_, count, error, parts) => {
    const { startRequested, db, server, update } = await prepare(parts, { id: 'c' })
    update.mockRejectedValue(new Error('down'))
    const payload = { runId: 'run', depth: 0, evenIfOff: false }
    await expect(startRequested(payload, 4, db, server)).rejects.toThrow('down')
    update.mockReset()
    await startRequested(payload, 5, db, server)
    const counted = update.mock.calls.filter(([collection]) => collection === 'core/rules')
    expect(counted).toHaveLength(count)
    expect(update).toHaveBeenCalledWith('core/rule_runs', 'run', expect.objectContaining({ error }))
})

test('a run of a schedule that no try could evaluate counts for the rule', async () => {
    const ofSchedule = { record_id: null }
    const { startRequested, db, server, update } = await prepare({}, null, [RULE], ofSchedule)
    const payload = { runId: 'run', depth: 0, evenIfOff: false }
    // The server ended each try, so none of them left an answer
    await startRequested(payload, 5, db, server)
    expect(update).toHaveBeenCalledWith('core/rules', 'r', { failed_runs: 1 })
})
