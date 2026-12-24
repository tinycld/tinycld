import {
    cleanUp,
    type DeletedOwnerPayload,
    startCleanUp,
} from '@tinycld/core/server/internal/automation/deleted-owner'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => {
    vi.restoreAllMocks()
})

interface Aggregate {
    where: {
        _and: readonly [
            {
                id?: { _gt?: string }
                enabled?: { _eq: boolean }
                rule?: { _in: string[] }
                size?: { _gt: number }
            },
            { id: { _gte: string; _lte: string } },
        ]
    }
    groupBy?: readonly string[]
}

/** A deleted user with `count` personal rules, each second one off, and a secret for each. Each read takes `read` ms. */
function fake(count: number, read: number) {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const idOf = (index: number, kind: string) => `${String(index).padStart(25, '0')}${kind}`
    const rules = new Map<string, boolean>()
    const secrets = new Map<string, string>()
    for (let index = 0; index < count; index++) {
        const id = idOf(index, 'A')
        rules.set(id, index % 2 === 0)
        secrets.set(idOf(index, 'B'), id)
    }
    const wheres: Aggregate['where']['_and'][0][] = []
    const aggregate = async (collection: string, { where, groupBy }: Aggregate) => {
        now += read
        const [given, part] = where._and
        if (collection === 'core/rules') wheres.push(given)
        // No rule here is above the limits of a save
        const isFound = (id: string) =>
            given.size === undefined &&
            id >= part.id._gte &&
            id <= part.id._lte &&
            id > (given.id?._gt ?? '')
        const ids =
            collection === 'core/rules'
                ? [...rules].filter(([, isOn]) => isOn === given.enabled?._eq).map(([id]) => id)
                : [...secrets]
                      .filter(([, rule]) => given.rule?._in.includes(rule))
                      .map(([id]) => id)
        const found = ids.filter(isFound)
        if (groupBy !== undefined) return found.map(id => ({ group: [id], values: {} }))
        return [{ group: [], values: { count: found.length, first: found[0], last: found.at(-1) } }]
    }
    const tx = {
        batch: async (parts: { id: string }[]) => {
            for (const { id } of parts) secrets.delete(id)
        },
        update: async (_collection: string, id: string) => void rules.set(id, false),
    }
    const db = {
        aggregate,
        get: async () => ({ id: 'ada', name: 'Ada', deleted: true }),
        transaction: (work: (handle: typeof tx) => unknown) => work(tx),
    }
    const jobs: DeletedOwnerPayload[] = [{ user: 'ada' }]
    const kv = new Map<string, unknown>()
    const server = {
        jobs: {
            enqueue: async (_name: string, payload: DeletedOwnerPayload) => jobs.push(payload),
        },
        kv: { set: async (key: string, value: unknown) => kv.set(key, value) },
        log: { warn: vi.fn(), error: vi.fn() },
    }
    const run = (payload: DeletedOwnerPayload) =>
        cleanUp(payload, ...([db, server] as unknown as [never, never]))
    /** The part in the transaction of the delete, with `left` ms for all of core. It gives the ms that it used. */
    const start = async (left: number) => {
        jobs.length = 0
        const begin = now
        const deadline = { left: () => Math.max(0, begin + left - now) }
        const given = [{ aggregate, ...tx }, 'ada', { ...server, deadline }]
        await startCleanUp(...(given as unknown as [never, never, never]))
        return now - begin
    }
    return { jobs, rules, secrets, kv, run, start, wheres }
}

// Else a job hands the same place to the next one, and the jobs have no end
test.each([10, 6_000])('each job does a part, also when each read takes %s ms', async read => {
    const { jobs, rules, secrets, kv, run, wheres } = fake(500, read)
    for (let count = 0; jobs.length > 0; count++) {
        expect(count).toBeLessThan(300)
        await run(jobs.shift() as DeletedOwnerPayload)
    }
    expect([...secrets.keys()]).toEqual([])
    expect([...rules.values()].filter(isOn => isOn)).toEqual([])
    expect(kv.size).toBe(1)
    // The index has `enabled` before `id`. Without it, each part reads all the rules of the person
    expect(wheres.every(({ enabled }) => enabled !== undefined)).toBe(true)
})

const JOBS = [{ user: 'ada' }, { user: 'ada', check: 1 }]

test('the delete itself takes away the secrets of almost each person', async () => {
    const { jobs, secrets, start } = fake(500, 1)
    expect(await start(3_500)).toBeLessThan(500)
    expect(secrets.size).toBe(0)
    expect(jobs).toEqual(JOBS)
})

// Else the clean-up, which can wait, refuses the delete: the other parts of core also need time
test.each([
    [3_500, 40],
    [600, 40],
    [400, 40],
])('with %s ms left, the clean-up leaves some for the other parts', async (left, read) => {
    const { jobs, secrets, start } = fake(5_000, read)
    const used = await start(left)
    expect(used).toBeLessThan(left)
    expect(secrets.size).toBeGreaterThan(0)
    expect(secrets.size).toBeLessThan(5_000)
    expect(jobs).toEqual(JOBS)
})

test.each([150, 0])('with %s ms left, the clean-up is all for its job', async left => {
    const { jobs, secrets, start, wheres } = fake(500, 1)
    expect(await start(left)).toBe(0)
    expect(wheres).toEqual([])
    expect(secrets.size).toBe(500)
    expect(jobs).toEqual(JOBS)
})
