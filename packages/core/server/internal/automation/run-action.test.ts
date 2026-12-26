import type { ActionContext, Row } from '@tinycld/core/server/automation/registry'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const COLLECTION = 'stub/cards'
const SECRET = 'a "b" c'
const CARD = { key: 'card', type: 'relation', relationTarget: COLLECTION } as const

/**
 * A step of the action `act`, on a server with a store for the rows and the marks. With `mayUse`, the rule names the
 * card `card`, and the package answers with it.
 */
async function prepare(
    act: (ctx: ActionContext) => Promise<void>,
    mayUse?: () => Promise<boolean>
) {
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
    // As the server: a write with no key has the key of its place in the attempt, and a key with an answer runs nothing
    const answers = new Map<string, unknown>()
    let place = 0
    const db = {
        as: () => userDb,
        async transaction(run: (tx: unknown) => Promise<unknown>, given?: { key: string }) {
            const key = given?.key ?? `place-${place++}`
            if (answers.has(key)) return answers.get(key)
            const answer = await run({
                as: () => userDb,
                aggregate,
            })
            answers.set(key, answer)
            committed.push(key)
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
                    params: [
                        { key: 'token', type: 'text', secret: true },
                        ...(mayUse ? [CARD] : []),
                    ],
                },
            ],
        },
        {
            server: { hooks, db, rpc: {} } as never,
            schema: { [COLLECTION]: { fields: {} } },
            actions: { act: { run: act, ...(mayUse && { mayUseRecord: { card: mayUse } }) } },
        }
    )
    if (mayUse) rows.set('card', { id: 'card', _version: 1 })
    const log = { error: vi.fn(), warn: vi.fn() }
    const params = { token: '__saved__', ...(mayUse && { card: 'card' }) }
    const action = { uid: 'a', ref: 'stub:act', params }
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
    /** One attempt of the job of the step. */
    const run = () => {
        place = 0
        return runAction(step)
    }
    return { run, rows, marks, set, kv, log, committed }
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

// The engine throws it when the memory is full
test('an action that throws `null` is in the log', async () => {
    const { run, log } = await prepare(() => Promise.reject(null))
    expect(await run()).toMatchObject({ status: 'error', message: 'The action failed.' })
    expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.action', expect.any(String), {
        ruleId: 'r',
        action: 'stub:act',
        error: 'null',
    })
})

// The end of the memory shows as one of the two, and the text for the user does not say it
test.each([null, undefined])('a check of a record that throws `%s` is in the log', async thrown => {
    const act = vi.fn()
    const { run, log } = await prepare(act, () => Promise.reject(thrown))
    expect(await run()).toMatchObject({
        status: 'error',
        message: 'This action cannot use the record that the rule names.',
    })
    expect(act).not.toHaveBeenCalled()
    expect(log.error).toHaveBeenCalledExactlyOnceWith('automation.action', expect.any(String), {
        ruleId: 'r',
        action: 'stub:act',
        error: String(thrown),
    })
})

test('a check of a record that says no is not in the log', async () => {
    const { run, log } = await prepare(vi.fn(), async () => false)
    expect(await run()).toMatchObject({ status: 'error' })
    expect(log.error).not.toHaveBeenCalled()
})

test('a read above the limit of the server has a text in the history, and is no defect', async () => {
    const tooLarge = Object.assign(new Error('4194305 bytes'), { code: 'result_too_large' })
    const { run, log } = await prepare(async () => {
        throw tooLarge
    })
    expect(await run()).toEqual({
        ref: 'stub:act',
        status: 'error',
        message: 'This action needs more data than the server can read at one time.',
    })
    expect(log.error).not.toHaveBeenCalled()
})

test('an action gets no object with full authority', async () => {
    const names: string[] = []
    const { run } = await prepare(async ctx => void names.push(...Object.keys(ctx)))
    await run()
    expect(names.sort()).toEqual([
        'cutFields',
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

describe('an action writes one time', () => {
    const SECOND_WRITE = {
        ref: 'stub:act',
        status: 'error',
        message: expect.stringContaining('more than one time'),
    }
    const add = (ctx: ActionContext, id: string) =>
        ctx.write(async tx => void (await tx.create(COLLECTION as 'users', { id } as never)))

    test('and a second call is an error', async () => {
        const { run, rows, committed } = await prepare(async ctx => {
            await add(ctx, 'first')
            await add(ctx, 'second')
        })
        expect(await run()).toEqual(SECOND_WRITE)
        expect([...rows.keys()]).toEqual(['first'])
        expect(committed).toEqual(['action-write-of-step'])
    })

    test('also when the two calls are at the same time', async () => {
        const { run, rows } = await prepare(
            async ctx => void (await Promise.all([add(ctx, 'first'), add(ctx, 'second')]))
        )
        expect(await run()).toEqual(SECOND_WRITE)
        await vi.advanceTimersByTimeAsync(0)
        expect([...rows.keys()]).toEqual(['first'])
    })

    test('also when the first attempt was cut after its write', async () => {
        let attempts = 0
        const { run, rows, committed } = await prepare(async ctx => {
            attempts++
            await add(ctx, `of attempt ${attempts}`)
            if (attempts === 1) await new Promise(() => {})
        })
        void run()
        await vi.advanceTimersByTimeAsync(0)
        expect(committed).toEqual(['action-write-of-step'])
        expect(await run()).toEqual({ ref: 'stub:act', status: 'ok' })
        expect(attempts).toBe(2)
        expect([...rows.keys()]).toEqual(['of attempt 1'])
    })

    // The second attempt finds only `b` and `c`. With the answer of `a` for the write of `b`, it would end with no error
    test('and one write for each record that is left loses none with no error', async () => {
        const written = new Set<string>()
        let isCut = true
        const { run } = await prepare(async ctx => {
            const left = ['a', 'b', 'c'].filter(id => !written.has(id))
            for (const id of left) {
                await ctx.write(async () => void written.add(id))
                if (isCut) await new Promise(() => {})
            }
        })
        void run()
        await vi.advanceTimersByTimeAsync(0)
        expect([...written]).toEqual(['a'])
        isCut = false
        expect(await run()).toEqual(SECOND_WRITE)
    })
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
