import type { Db } from 'ferrobase:server'
import type { TriggerParts } from '@tinycld/core/server/automation/registry'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { afterEach, describe, expect, test, vi } from 'vitest'

const RULE = {
    id: 'r',
    scope: 'org',
    owner: 'u',
    enabled: true,
    trigger_ref: 'stub:card-added',
    actions: [],
}

/** The jobs with a trigger on a collection that has no rows, and one rule. */
async function prepare(parts: TriggerParts = {}, stored: object | null = null) {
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
                db: { get: async () => stored },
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
    const run = { id: 'run', rule: 'r', collection: 'stub/cards', record_id: 'c' }
    const update = vi.fn()
    const create = vi.fn(async (_collection: string, _values: object) => run)
    const tx = {
        get: async (collection: string) =>
            collection === 'core/rules' ? RULE : { ...run, finished_at: null, run_plan: null },
        find: async () => [RULE],
        create,
        update,
    }
    // As in a job that runs again: a transaction whose key has an answer does not run
    const answers = new Map<string, unknown>()
    const transaction = async (
        body: (given: typeof tx) => unknown,
        { key }: { key?: string } = {}
    ) => {
        if (key !== undefined && answers.has(key)) return answers.get(key)
        const answer = await body(tx)
        if (key !== undefined) answers.set(key, answer)
        return answer
    }
    const db = { ...tx, transaction }
    const log = { warn: vi.fn(), error: vi.fn() }
    const engine = { log, jobs: { enqueue: vi.fn() } } as unknown as EngineServer
    const server = { ...engine, checkOffRule: vi.fn() }
    return { dispatch, startRequested, db: db as unknown as Db, server, log, update, create }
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
    const changes = JSON.stringify([change])
    const payload = { triggerRef: 'stub:card-added', changes, depth: 0, sourceRule: null }
    await dispatch(payload, 1, db, server)
    expect(log.warn).toHaveBeenCalledExactlyOnceWith('automation.dispatch', expect.any(String), {
        trigger: 'stub:card-added',
        record: 'c',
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
    const changes = JSON.stringify([change])
    const payload = { triggerRef: 'stub:card-added', changes, depth: 0, sourceRule: null }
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
    await dispatch({ ...payload, changes: JSON.stringify(changes) }, 1, db, server)
    expect(accepts).not.toHaveBeenCalled()
    expect(vi.mocked(server.jobs.enqueue).mock.calls).toEqual(
        [0, 50, 100].map(start => [
            'automation-dispatch',
            { ...payload, changes: JSON.stringify(changes.slice(start, start + 50)) },
        ])
    )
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
    const payload = { ...base, changes: JSON.stringify(changes) }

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
        const run = () => {
            attempt += 1
            return dispatch(payload, attempt, db, server)
        }
        return { run, seen, time, enqueue: vi.mocked(enqueue) }
    }
    const rest = ['automation-dispatch', { ...base, changes: JSON.stringify(changes.slice(2)) }]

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
        expect(enqueue.mock.calls).toEqual([rest])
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
        const two = { ...payload, changes: JSON.stringify(changes.slice(0, 2)) }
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
        await run()
        expect(enqueue).toHaveBeenLastCalledWith(...rest)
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
})
