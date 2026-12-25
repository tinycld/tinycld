import type { ActionContext, Row } from '@tinycld/core/server/automation/registry'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { beforeEach, expect, test, vi } from 'vitest'

const COLLECTION = 'stub/cards'
const SECRET = 'a "b" c'

/** A step of the action `act`, on a server with a store for the rows and the marks. */
async function prepare(act: (ctx: ActionContext) => Promise<void>) {
    // The list of the entries is of the module, and it closes at the first read
    vi.resetModules()
    const registry = await import('@tinycld/core/server/automation/registry')
    const { runAction } = await import('@tinycld/core/server/internal/automation/run-action')
    const rows = new Map<string, Row & { _version: number }>()
    const marks = new Map<string, unknown>()
    const set = vi.fn(async (key: string, value: unknown) => void marks.set(key, value))
    const kv = { set, delete: async (key: string) => marks.delete(key) }
    const committed: string[] = []
    const aggregate = aggregateUsers(() => [{ id: 'u', role: 'member' }])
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
            const answer = await run({
                as: () => userDb,
                aggregate,
            })
            committed.push('commit')
            return answer
        },
    }
    const hooks = { beforeCommit: vi.fn(), after: vi.fn() }
    registry.provideAutomation(
        'stub',
        {
            actions: [
                {
                    id: 'act',
                    label: 'Act',
                    kind: 'native',
                    params: [{ key: 'token', type: 'text', secret: true }],
                },
            ],
        },
        {
            server: { hooks, db, rpc: {} } as never,
            schema: {},
            actions: { act: { run: act } },
        }
    )
    const log = { error: vi.fn(), warn: vi.fn() }
    const action = { uid: 'a', ref: 'stub:act', params: { token: '__saved__' } }
    const step = {
        action,
        rule: { id: 'r', name: 'rule', scope: 'personal' },
        owner: { id: 'u', role: 'member' },
        trigger: { ref: 'stub:x', collection: COLLECTION },
        record: null,
        fields: null,
        depth: 1,
        db: {
            aggregate,
            get: async () => ({ actions: [action] }),
            find: async () => [{ value: SECRET }],
        },
        server: { kv, log },
    } as unknown as PlannedStep
    return { run: () => runAction(step), rows, marks, set, kv, log, committed }
}

beforeEach(() => {
    vi.useFakeTimers()
    return () => vi.useRealTimers()
})

test('`write` marks each record with the version that it gives', async () => {
    const { run, rows, marks, set } = await prepare(ctx =>
        ctx.write(async tx => {
            await tx.update('users', 'person', { name: 'b' })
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
    expect(set.mock.calls.map(([key, value]) => [key, value])).toEqual([
        ['chain:users:person:1', mark],
        ['chain:stub/cards:new:1', mark],
        ['chain:stub/cards:old:5', mark],
        ['chain:stub/cards:old:6', mark],
        // A delete gives no version, and it must be newer than the row
        ['chain:stub/cards:gone:8', mark],
    ])
    // The hook of `users` reads its mark after the commit. Each other mark did its work.
    expect([...marks.keys()]).toEqual(['chain:users:person:1'])
})

test('marks that stay do not make an error of a write that is there', async () => {
    const { run, rows, kv, log } = await prepare(ctx =>
        ctx.write(async tx => void (await tx.create(COLLECTION as 'users', { id: 'new' } as never)))
    )
    kv.delete = () => Promise.reject(new Error('busy'))
    expect(await run()).toEqual({ ref: 'stub:act', status: 'ok' })
    expect([...rows.keys()]).toEqual(['new'])
    expect(log.warn).toHaveBeenCalledTimes(1)
})

test('the log has no secret, also not as JSON or as a part of a URL', async () => {
    const { run, log } = await prepare(async ({ params }) => {
        const { token = '' } = params
        const forms = [
            token,
            JSON.stringify({ token }),
            `https://x.test/?t=${encodeURIComponent(token)}`,
        ]
        throw new TypeError(forms.join(' '))
    })
    expect(await run()).toMatchObject({ status: 'error', message: 'The action failed.' })
    expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.action', expect.any(String), {
        ruleId: 'r',
        action: 'stub:act',
        error: 'TypeError: [secret] {"token":"[secret]"} https://x.test/?t=[secret]',
    })
})

test('an action gets no object with full authority', async () => {
    const names: string[] = []
    const { run } = await prepare(async ctx => void names.push(...Object.keys(ctx)))
    await run()
    expect(names.sort()).toEqual([
        'db',
        'files',
        'owner',
        'params',
        'record',
        'row',
        'rule',
        'signal',
        'skip',
        'trigger',
        'write',
    ])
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
