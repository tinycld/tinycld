import type { Db } from 'ferrobase:server'
import type { Row } from '@tinycld/core/server/automation/registry'
import { CORE_SHAPE } from '@tinycld/core/server/internal/automation/core-shape'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { CORE_AUTOMATION } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { describe, expect, test, vi } from 'vitest'

type Tables = Map<string, Map<string, Row>>
type OneRow = { id: { _eq?: string; _in?: string[] } }

/** A `Db` with real transactions: what one writes is there only after its commit, which a test can make fail. */
function fakeDb() {
    let tables: Tables = new Map()
    /** The values of `kv`, which are a part of a transaction too. */
    let stored = new Map<string, unknown>()
    /** How long `kv` keeps each value, in ms. */
    const lives = new Map<string, number>()
    /** The commits that are good before the one that fails. Below 0, none fails. */
    let goodCommits = -1
    let isOpen = false
    let made = 0
    let isRefused = (_name: string, _set: object) => false

    function tableOf(given: Tables, name: string) {
        const table = given.get(name) ?? new Map<string, Row>()
        given.set(name, table)
        return table
    }
    function accessTo(given: Tables) {
        const access = {
            get: async (name: string, id: string) => tableOf(given, name).get(id) ?? null,
            find: async (name: string) => [...tableOf(given, name).values()],
            async create(name: string, values: object) {
                made += 1
                const row = { id: `made-${made}`, ...values, _version: 1 }
                tableOf(given, name).set(row.id, row)
                return row
            },
            async update(name: string, id: string, set: object) {
                if (isRefused(name, set)) throw new Error('out of memory')
                const old = tableOf(given, name).get(id)
                const row = { ...old, ...set, id, _version: Number(old?._version ?? 0) + 1 }
                tableOf(given, name).set(id, row)
                return row
            },
            async delete(name: string, id: string) {
                tableOf(given, name).delete(id)
            },
            /** A step asks for users by their role, and else only for some fields of one row. */
            async aggregate(name: string, query: { where: OneRow; groupBy: string[] }) {
                const { id } = query.where
                if (name === 'users' && '_in' in id) {
                    return aggregateUsers(() => [...tableOf(given, 'users').values()])(name, query)
                }
                const row = tableOf(given, name).get(String(id._eq))
                if (row === undefined) return []
                return [{ group: query.groupBy.map(key => row[key] ?? null) }]
            },
            as: () => access,
        }
        return access
    }
    async function commit(run: (tx: unknown) => Promise<unknown>) {
        const copy: Tables = new Map([...tables].map(([name, rows]) => [name, new Map(rows)]))
        const before = new Map(stored)
        const undo = (error: unknown) => {
            stored = before
            throw error
        }
        isOpen = true
        const answer = await run(accessTo(copy))
            .catch(undo)
            .finally(() => {
                isOpen = false
            })
        if (goodCommits-- === 0) {
            undo(Object.assign(new Error('the disk is full'), { code: 'storage' }))
        }
        tables = copy
        return answer
    }
    // One at a time, as on the server
    let last: Promise<unknown> = Promise.resolve()
    function transaction(run: (tx: unknown) => Promise<unknown>) {
        const next = last.then(() => commit(run))
        last = next.catch(() => {})
        return next
    }
    const now = {
        get: (name: string, id: string) => accessTo(tables).get(name, id),
        find: (name: string) => accessTo(tables).find(name),
        aggregate: (...args: Parameters<ReturnType<typeof accessTo>['aggregate']>) =>
            accessTo(tables).aggregate(...args),
    }
    const kv = {
        get: async (key: string) => stored.get(key) ?? null,
        async set(key: string, value: unknown, { ifAbsent = false, ttl = 0 } = {}) {
            if (ifAbsent && stored.has(key)) return false
            stored.set(key, value)
            lives.set(key, ttl)
            return true
        },
        delete: async (key: string) => stored.delete(key),
    }
    return {
        kv,
        lives,
        isInTransaction: () => isOpen,
        db: { ...now, as: () => now, transaction } as unknown as Db,
        put: (name: string, row: Row) => void tableOf(tables, name).set(row.id, row),
        rows: (name: string) => [...tableOf(tables, name).values()],
        /** With `after`, that many commits are good first. */
        refuseNextCommit: (after = 0) => {
            goodCommits = after
        },
        /** From now on, each update for which `refused` is true fails. */
        refuseUpdates: (refused: typeof isRefused) => {
            isRefused = refused
        },
    }
}

const APPLY_LABEL = { uid: 'a', ref: 'core:apply-label', params: { label: 'label' } }
const NOTIFY = { uid: 'a', ref: 'core:notify', params: { title: 'Hello' } }

/** A run with one action. */
async function prepare(action: object = APPLY_LABEL, { hasNotify = true } = {}) {
    // The list of the entries is of the module, and it closes at the first read
    vi.resetModules()
    const { addEntries } = await import('@tinycld/core/server/internal/automation/entries')
    const { notifyOwner } = await import('@tinycld/core/server/internal/automation/notify-owner')
    const { guardStep, runStep, STEP_ATTEMPTS } = await import(
        '@tinycld/core/server/internal/automation/run-step'
    )
    const fake = fakeDb()
    addEntries(
        'core',
        CORE_AUTOMATION,
        {
            server: {
                hooks: { beforeCommit: vi.fn(), after: vi.fn() },
                db: fake.db,
                rpc: { define: vi.fn() },
            } as never,
            schema: CORE_SHAPE,
            actions: { 'apply-label': { mayUseRecord: { label: async () => true } } },
        },
        { waiting: ['form-submitted'], sends: hasNotify ? { notify: notifyOwner } : {} }
    )
    fake.put('users', { id: 'ada', role: 'admin' })
    fake.put('users', { id: 'new', role: 'member' })
    fake.put('core/labels', { id: 'label', name: 'Red' })
    fake.put('core/rules', { id: 'rule', name: 'A', scope: 'org', owner: 'ada', enabled: true })
    fake.put('core/rule_runs', {
        id: 'run',
        rule: 'rule',
        record_id: 'new',
        collection: 'users',
        results: [],
        run_plan: {
            trigger: 'core:user-added',
            owner: 'ada',
            depth: 0,
            evenIfOff: false,
            actions: [action],
            fields: [],
        },
    })
    const server = {
        jobs: { enqueue: vi.fn() },
        kv: fake.kv,
        log: { warn: vi.fn(), error: vi.fn() },
        notify: { notifyUsers: vi.fn(), notifyAdministrators: vi.fn() },
    } as unknown as EngineServer
    const step = (attempt = 1, runIds = ['run']) =>
        runStep({ runIds, action: 0 }, attempt, fake.db, server)
    const guard = (runIds = ['run']) => guardStep({ runIds, action: 0 }, fake.db, server)
    return { ...fake, step, guard, server, attempts: STEP_ATTEMPTS }
}

test('a notification has the same key when its step runs again', async () => {
    const { step, rows, server, refuseNextCommit } = await prepare(NOTIFY)
    const { notifyUsers } = server.notify
    refuseNextCommit()
    await expect(step()).rejects.toThrow('the disk is full')
    await step()
    const record = { collection: 'users', id: 'new' }
    const call = [
        ['ada'],
        { type: 'automation', title: 'Hello', record },
        { key: 'automation:run:0' },
    ]
    // With one key, the delivery makes one notification
    expect(vi.mocked(notifyUsers).mock.calls).toEqual([call, call])
    expect(rows('core/rule_runs')).toMatchObject([
        { results: [{ ref: 'core:notify', status: 'ok' }], run_plan: null },
    ])
})

test('an action of core with no function is an error of the step', async () => {
    const { step, rows } = await prepare(NOTIFY, { hasNotify: false })
    await step()
    expect(rows('core/rule_runs')).toMatchObject([
        { results: [{ status: 'error', message: 'This server cannot run this action.' }] },
    ])
})

// A stop of the server between the two would lose the notice
test('the job of `onRun` is made in the transaction that ends the run', async () => {
    const { step, server, isInTransaction } = await prepare()
    const { provideTriggerParts } = await import('@tinycld/core/server/internal/automation/entries')
    const onRun = vi.fn()
    provideTriggerParts('core:user-added', { onRun })
    const made: [string, boolean][] = []
    vi.mocked(server.jobs.enqueue).mockImplementation(async name => {
        made.push([name, isInTransaction()])
        return 'job'
    })
    await step()
    expect(made).toEqual([['automation-on-run', true]])
    expect(onRun).not.toHaveBeenCalled()
})

const DONE = [{ ref: 'core:apply-label', status: 'ok' }]

test('the row of an action and its result are one transaction, and the job runs again', async () => {
    const { step, rows, refuseNextCommit } = await prepare()
    refuseNextCommit()
    await expect(step()).rejects.toThrow('core:apply-label')
    expect(rows('core/label_assignments')).toEqual([])
    expect(rows('core/rule_runs')).toMatchObject([{ results: [], run_plan: { owner: 'ada' } }])
    await step()
    await step()
    expect(rows('core/label_assignments')).toMatchObject([
        { label: 'label', record_id: 'new', collection: 'users', user: 'ada' },
    ])
    expect(rows('core/rule_runs')).toMatchObject([{ results: DONE, run_plan: null }])
})

describe('a run that no attempt can go on with', () => {
    const NOT_FINISHED =
        'The server could not finish this run. It is not known if the last action was done.'
    const startsNext = ['automation-step', { runIds: ['next'], action: 0 }]
    /** What the last attempt makes before all other work. */
    const guardOf = (...runIds: string[]) => ['automation-step-guard', { runIds, action: 0 }]
    const startsGuard = guardOf('run', 'next')

    // Each action of the run fails, so its end counts for the rule
    async function prepareRun(actions: object[]) {
        const all = await prepare(NOTIFY, { hasNotify: false })
        const [run] = all.rows('core/rule_runs')
        const plan = run?.run_plan as object
        all.put('core/rule_runs', { ...run, id: 'run', run_plan: { ...plan, actions } })
        const { enqueue } = all.server.jobs
        return { ...all, enqueue: vi.mocked(enqueue) }
    }

    test.each<[string, object[], (name: string, set: object) => boolean]>([
        ['its end', [NOTIFY], (_name, set) => 'finished_at' in set && 'results' in set],
        ['a result', [NOTIFY, NOTIFY], (_name, set) => 'results' in set],
        ['the failure of the rule', [NOTIFY], name => name === 'core/rules'],
    ])('for the write of %s ends, and the next run starts', async (_what, actions, isRefused) => {
        const { step, attempts, rows, refuseUpdates, enqueue } = await prepareRun(actions)
        refuseUpdates(isRefused)
        for (let attempt = 1; attempt < attempts; attempt++) {
            await expect(step(attempt, ['run', 'next'])).rejects.toThrow('out of memory')
        }
        expect(rows('core/rule_runs')).toMatchObject([{ results: [], run_plan: { actions } }])
        enqueue.mockClear()
        await step(attempts, ['run', 'next'])
        expect(rows('core/rule_runs')).toMatchObject([
            { error: NOT_FINISHED, run_plan: null, finished_at: expect.any(Number) },
        ])
        expect(enqueue.mock.calls).toEqual([startsGuard, startsNext])
        // The server gave an error, so it is not the size of the rule
        expect(rows('core/rules')).toMatchObject([{ enabled: true }])
        expect(rows('core/rules')[0]?.failed_runs).toBeUndefined()
    })

    // Only the ids are in the notice: the run and the rule can be too large to read
    test.each([
        ['tells the trigger of its rule', 'core:user-added', 1],
        ['tells no trigger that the rule got after it', 'core:form-submitted', 0],
    ])('%s', async (_what, trigger_ref, count) => {
        const { step, attempts, put, rows, enqueue } = await prepareRun([NOTIFY])
        const { provideTriggerParts } = await import(
            '@tinycld/core/server/internal/automation/entries'
        )
        provideTriggerParts('core:user-added', { onRun: vi.fn() })
        const [rule] = rows('core/rules')
        put('core/rules', { ...rule, id: 'rule', trigger_ref })
        await step(attempts)
        const told = enqueue.mock.calls.filter(([name]) => name === 'automation-on-run')
        expect(told).toHaveLength(count)
        if (count === 0) return
        expect(told[0]?.[1]).toEqual({
            triggerRef: 'core:user-added',
            record: {
                collection: 'users',
                id: 'new',
                atEvent: null,
                cutAtEvent: [],
                gone: { record: { id: 'new' }, cutFields: expect.arrayContaining(['name']) },
                isTooLarge: true,
            },
            notices: [
                {
                    rule: { id: 'rule', name: '' },
                    isNameCut: true,
                    runId: 'run',
                    matched: true,
                    failed: true,
                    limitReached: false,
                },
            ],
        })
    })

    // The end of a job with no memory runs no code, so only this stays of attempt 5
    const STARTED = 'step-started:run:0'

    test('counts as a failure of the rule when attempt 5 started and gave no error', async () => {
        const { step, attempts, put, rows, server } = await prepareRun([NOTIFY])
        const [rule] = rows('core/rules')
        put('core/rules', { ...rule, id: 'rule', failed_runs: 19 })
        await server.kv.set(STARTED, true)
        await step(attempts)
        await step(attempts)
        expect(rows('core/rules')).toMatchObject([{ enabled: false, failed_runs: 20 }])
        expect(server.notify.notifyUsers).toHaveBeenCalledTimes(1)
        expect(server.log.error).toHaveBeenCalledTimes(1)
    })

    test('does not count when a full disk refused each write of attempt 5', async () => {
        const { step, attempts, rows, server, refuseUpdates } = await prepareRun([NOTIFY])
        const isFull = vi.spyOn(server.kv, 'set').mockRejectedValue(new Error('the disk is full'))
        refuseUpdates(() => true)
        // The error of the job is the first one, and not the one of a mark
        await expect(step(attempts - 1)).rejects.toThrow('out of memory')
        isFull.mockRestore()
        refuseUpdates(() => false)
        await step(attempts)
        expect(rows('core/rule_runs')).toMatchObject([{ error: NOT_FINISHED, run_plan: null }])
        expect(rows('core/rules')[0]?.failed_runs).toBeUndefined()
    })

    test('attempt 5 says that it started before it reads the run', async () => {
        const { step, attempts, server, db, lives } = await prepareRun([NOTIFY])
        const seen: unknown[] = []
        vi.spyOn(db, 'get').mockImplementation(async () => {
            seen.push(await server.kv.get(STARTED))
            return null as never
        })
        await step(attempts - 2)
        await step(attempts - 1)
        expect(seen).toEqual([null, true])
        expect(lives.get(STARTED)).toBe(30 * 24 * 60 * 60 * 1000)
    })

    test('ends also when its rule cannot be counted', async () => {
        const { step, attempts, rows, refuseUpdates, enqueue, server } = await prepareRun([NOTIFY])
        await server.kv.set(STARTED, true)
        refuseUpdates(name => name === 'core/rules')
        await expect(step(attempts, ['run', 'next'])).rejects.toThrow('out of memory')
        expect(rows('core/rule_runs')).toMatchObject([{ error: NOT_FINISHED, run_plan: null }])
        expect(enqueue.mock.calls).toEqual([startsGuard, startsNext])
    })

    test('stays as it is when the step has its result', async () => {
        const { step, attempts, rows, enqueue, server, lives } = await prepareRun([NOTIFY, NOTIFY])
        await step(1, ['run', 'next'])
        const before = rows('core/rule_runs')
        enqueue.mockClear()
        await step(attempts, ['run', 'next'])
        expect(rows('core/rule_runs')).toEqual(before)
        expect(enqueue.mock.calls).toEqual([startsGuard])
        expect(server.log.error).not.toHaveBeenCalled()
        // The server can be off for days before the last attempt
        expect(lives.get('step-done:run:0')).toBe(30 * 24 * 60 * 60 * 1000)
    })

    test('stays as it is when it has its end, and starts the next one only one time', async () => {
        const { step, attempts, rows, enqueue, server, lives } = await prepareRun([NOTIFY])
        await step(1, ['run', 'next'])
        const before = rows('core/rule_runs')
        await step(attempts, ['run', 'next'])
        expect(rows('core/rule_runs')).toEqual(before)
        expect(enqueue.mock.calls).toEqual([startsNext, startsGuard])
        expect(server.log.error).not.toHaveBeenCalled()
        expect(lives.get('after-run:run')).toBe(30 * 24 * 60 * 60 * 1000)
    })

    test.each(['update', 'commit'])('is in the log when the %s of its end fails', async what => {
        const { step, attempts, refuseUpdates, refuseNextCommit, server } = await prepareRun([
            NOTIFY,
        ])
        // The first commit is that of the guard
        if (what === 'commit') refuseNextCommit(1)
        else refuseUpdates(() => true)
        await expect(step(attempts)).rejects.toThrow()
        expect(vi.mocked(server.log.error).mock.calls).toEqual([
            ['automation.step', 'a run could not go on', { runId: 'run', action: 0 }],
        ])
    })

    test('has its end also when no guard can be made', async () => {
        const { step, attempts, rows, enqueue, server } = await prepareRun([NOTIFY])
        enqueue.mockRejectedValueOnce(new Error('the disk is full'))
        await step(attempts, ['run', 'next'])
        expect(rows('core/rule_runs')).toMatchObject([{ error: NOT_FINISHED }])
        expect(enqueue.mock.calls).toEqual([startsGuard, startsNext])
        expect(server.log.error).toHaveBeenCalledWith('automation.step', 'a run has no guard', {
            runId: 'run',
            error: 'Error: the disk is full',
        })
    })

    test('gets nothing more from the guard after its last attempt', async () => {
        const { step, guard, attempts, put, rows, enqueue, server } = await prepareRun([NOTIFY])
        const [rule] = rows('core/rules')
        put('core/rules', { ...rule, id: 'rule', failed_runs: 5 })
        await server.kv.set(STARTED, true)
        await step(attempts, ['run', 'next'])
        const before = [rows('core/rule_runs'), rows('core/rules')]
        enqueue.mockClear()
        vi.mocked(server.log.error).mockClear()
        await guard(['run', 'next'])
        expect([rows('core/rule_runs'), rows('core/rules')]).toEqual(before)
        expect(enqueue).not.toHaveBeenCalled()
        expect(server.log.error).not.toHaveBeenCalled()
    })

    test('has one end and one failure when the guard comes before the attempt', async () => {
        const { step, guard, attempts, put, rows, enqueue, server } = await prepareRun([NOTIFY])
        const [rule] = rows('core/rules')
        put('core/rules', { ...rule, id: 'rule', failed_runs: 5 })
        await server.kv.set(STARTED, true)
        await guard(['run', 'next'])
        await step(attempts, ['run', 'next'])
        expect(rows('core/rule_runs')).toMatchObject([{ error: NOT_FINISHED }])
        expect(rows('core/rules')).toMatchObject([{ failed_runs: 6 }])
        expect(enqueue.mock.calls).toEqual([startsNext, startsGuard])
    })

    test('starts the next one when it went away with its rule', async () => {
        const { step, attempts, enqueue } = await prepareRun([NOTIFY])
        await step(attempts, ['gone', 'next'])
        expect(enqueue.mock.calls).toEqual([guardOf('gone', 'next'), startsNext])
    })
})

test('two jobs of one step write one row', async () => {
    const { step, rows } = await prepare()
    await Promise.all([step(), step()])
    expect(rows('core/label_assignments')).toHaveLength(1)
    expect(rows('core/rule_runs')).toMatchObject([{ results: DONE }])
})
