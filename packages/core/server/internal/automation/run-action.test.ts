import type { ActionContext, Row } from '@tinycld/core/server/automation/registry'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import { beforeEach, expect, test, vi } from 'vitest'

const COLLECTION = 'stub/cards'

/** A step of the action `act`, on a server with a store for the rows and the marks. */
async function prepare(act: (ctx: ActionContext) => Promise<void>) {
    // The list of the entries is of the module, and it closes at the first read
    vi.resetModules()
    const registry = await import('@tinycld/core/server/automation/registry')
    const { runAction } = await import('@tinycld/core/server/internal/automation/run-action')
    const rows = new Map<string, Row & { _version: number }>()
    const marks = new Map<string, unknown>()
    const committed: string[] = []
    const userDb = {
        get: async (_collection: string, id: string) => rows.get(id) ?? null,
        find: async () => [...rows.values()],
        aggregate: async () => [],
        async create(_collection: string, record: Row) {
            const row = { ...record, id: record.id ?? 'made', _version: 1 }
            rows.set(row.id, row)
            return row
        },
        async update(_collection: string, id: string, set: Row) {
            const row = { ...rows.get(id), ...set, id, _version: (rows.get(id)?._version ?? 0) + 1 }
            rows.set(id, row)
            return row
        },
        delete: async (_collection: string, id: string) => void rows.delete(id),
        batch: async () => {},
    }
    const db = {
        as: () => userDb,
        async transaction(run: (tx: unknown) => Promise<unknown>) {
            const answer = await run({ as: () => userDb })
            committed.push('commit')
            return answer
        },
    }
    const hooks = { beforeCommit: vi.fn(), after: vi.fn() }
    registry.provideAutomation(
        'stub',
        { actions: [{ id: 'act', label: 'Act', kind: 'native', params: [] }] },
        {
            server: { hooks, db, rpc: {} } as never,
            schema: {},
            actions: { act: { run: act } },
        }
    )
    const step = {
        action: { uid: 'a', ref: 'stub:act', params: {} },
        rule: { id: 'r', name: 'rule', scope: 'personal' },
        owner: { id: 'u', role: 'member' },
        trigger: { ref: 'stub:x', collection: COLLECTION },
        record: null,
        depth: 1,
        server: {
            kv: { set: async (key: string, value: unknown) => void marks.set(key, value) },
            log: { error: vi.fn() },
        },
    } as unknown as PlannedStep
    return { run: () => runAction(step), rows, marks, committed }
}

beforeEach(() => {
    vi.useFakeTimers()
    return () => vi.useRealTimers()
})

test('`write` marks each record with the version that it gives', async () => {
    const { run, rows, marks } = await prepare(ctx =>
        ctx.write(async tx => {
            await tx.create(COLLECTION as 'users', { id: 'new' } as never)
            await tx.update(COLLECTION as 'users', 'old', { name: 'b' })
            await tx.update(COLLECTION as 'users', 'old', { name: 'c' })
            await tx.delete(COLLECTION as 'users', 'gone')
        })
    )
    rows.set('old', { id: 'old', _version: 4 })
    rows.set('gone', { id: 'gone', _version: 7 })
    expect(await run()).toEqual({ ref: 'stub:act', status: 'ok' })
    const mark = { ruleId: 'r', depth: 1 }
    expect(Object.fromEntries(marks)).toEqual({
        'chain:stub/cards:new': { ...mark, version: 1 },
        'chain:stub/cards:old': { ...mark, version: 6 },
        // A delete gives no version, and it must be newer than the row
        'chain:stub/cards:gone': { ...mark, version: 8 },
    })
})

test('the database of an action only reads, and the one of `write` has no unmarked write', async () => {
    const names: string[][] = []
    const { run } = await prepare(async ctx => {
        names.push(Object.keys(ctx.db).sort())
        await ctx.write(async tx => {
            names.push(Object.keys(tx).sort())
        })
    })
    await run()
    expect(names).toEqual([
        ['find', 'get'],
        ['create', 'delete', 'find', 'get', 'update'],
    ])
})

test('a write that ends after the time limit does not commit', async () => {
    const late = Promise.withResolvers<void>()
    const { run, committed } = await prepare(ctx => ctx.write(() => late.promise))
    const result = run()
    await vi.advanceTimersByTimeAsync(8_000)
    expect(await result).toMatchObject({ status: 'error', message: 'The action took too long.' })
    late.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(committed).toEqual([])
})
