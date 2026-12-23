import type { Db } from 'ferrobase:server'
import type { TriggerParts } from '@tinycld/core/server/automation/registry'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { expect, test, vi } from 'vitest'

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
                rpc: {},
            } as never,
            schema: { 'stub/cards': { fields: { title: { type: 'text' } } } },
            triggers: { 'card-added': parts },
        }
    )
    const run = { id: 'run', rule: 'r', collection: 'stub/cards', record_id: 'c' }
    const update = vi.fn()
    const tx = {
        get: async (collection: string) =>
            collection === 'core/rules' ? RULE : { ...run, finished_at: null, run_plan: null },
        find: async () => [RULE],
        update,
    }
    const db = { ...tx, transaction: (body: (given: typeof tx) => unknown) => body(tx) }
    const log = { warn: vi.fn(), error: vi.fn() }
    const server = { log, jobs: { enqueue: vi.fn() } } as unknown as EngineServer
    return { dispatch, startRequested, db: db as unknown as Db, server, log, update }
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
    await dispatch(payload, db, server)
    expect(log.warn).toHaveBeenCalledExactlyOnceWith('automation.dispatch', expect.any(String), {
        trigger: 'stub:card-added',
        record: 'c',
    })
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
    await dispatch({ ...payload, changes: JSON.stringify(changes) }, db, server)
    expect(accepts).not.toHaveBeenCalled()
    expect(vi.mocked(server.jobs.enqueue).mock.calls).toEqual(
        [0, 50, 100].map(start => [
            'automation-dispatch',
            { ...payload, changes: JSON.stringify(changes.slice(start, start + 50)) },
        ])
    )
})

test('a run that cannot start ends with an error at the last attempt', async () => {
    const accountsDown = { owners: () => Promise.reject(new Error('down')) }
    const { startRequested, db, server, log, update } = await prepare(accountsDown, { id: 'c' })
    const payload = { runId: 'run', depth: 0, evenIfOff: false }
    await expect(startRequested(payload, 1, db, server)).rejects.toThrow('down')
    expect(update).not.toHaveBeenCalled()
    await startRequested(payload, 5, db, server)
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
