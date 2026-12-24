import type { Db } from 'ferrobase:server'
import type { Row } from '@tinycld/core/server/automation/registry'
import { CORE_SHAPE } from '@tinycld/core/server/internal/automation/core-shape'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { CORE_AUTOMATION } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { expect, test, vi } from 'vitest'

type Tables = Map<string, Map<string, Row>>

/** A `Db` with real transactions: what one writes is there only after its commit, which a test can make fail. */
function fakeDb() {
    let tables: Tables = new Map()
    let isNextRefused = false
    let made = 0

    function tableOf(given: Tables, name: string) {
        const table = given.get(name) ?? new Map<string, Row>()
        given.set(name, table)
        return table
    }
    function accessTo(given: Tables) {
        const access = {
            get: async (name: string, id: string) => tableOf(given, name).get(id) ?? null,
            find: async (name: string) => [...tableOf(given, name).values()],
            aggregate: aggregateUsers(() => [...tableOf(given, 'users').values()]),
            async create(name: string, values: object) {
                made += 1
                const row = { id: `made-${made}`, ...values, _version: 1 }
                tableOf(given, name).set(row.id, row)
                return row
            },
            async update(name: string, id: string, set: object) {
                const old = tableOf(given, name).get(id)
                const row = { ...old, ...set, id, _version: Number(old?._version ?? 0) + 1 }
                tableOf(given, name).set(id, row)
                return row
            },
            async delete(name: string, id: string) {
                tableOf(given, name).delete(id)
            },
            as: () => access,
        }
        return access
    }
    async function commit(run: (tx: unknown) => Promise<unknown>) {
        const copy: Tables = new Map([...tables].map(([name, rows]) => [name, new Map(rows)]))
        const answer = await run(accessTo(copy))
        if (isNextRefused) {
            isNextRefused = false
            throw Object.assign(new Error('the disk is full'), { code: 'storage' })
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
        aggregate: aggregateUsers(() => [...tableOf(tables, 'users').values()]),
    }
    return {
        db: { ...now, as: () => now, transaction } as unknown as Db,
        put: (name: string, row: Row) => void tableOf(tables, name).set(row.id, row),
        rows: (name: string) => [...tableOf(tables, name).values()],
        refuseNextCommit: () => {
            isNextRefused = true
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
    const { runStep } = await import('@tinycld/core/server/internal/automation/run-step')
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
        kv: { set: vi.fn(async () => true), delete: vi.fn(async () => true) },
        log: { warn: vi.fn(), error: vi.fn() },
        notify: { notifyUsers: vi.fn(), notifyAdministrators: vi.fn() },
    } as unknown as EngineServer
    const step = () => runStep({ runIds: ['run'], action: 0 }, 1, fake.db, server)
    return { ...fake, step, server }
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

test('two jobs of one step write one row', async () => {
    const { step, rows } = await prepare()
    await Promise.all([step(), step()])
    expect(rows('core/label_assignments')).toHaveLength(1)
    expect(rows('core/rule_runs')).toMatchObject([{ results: DONE }])
})
