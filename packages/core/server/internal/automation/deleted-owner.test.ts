import {
    cleanUp,
    type DeletedOwnerPayload,
    startCleanUp,
} from '@tinycld/core/server/internal/automation/deleted-owner'
import { aggregateUsers } from '@tinycld/core/server/internal/automation/test-users'
import { afterEach, expect, test, vi } from 'vitest'

afterEach(() => {
    vi.restoreAllMocks()
})

interface Part {
    _and: readonly [
        {
            id?: { _gt?: string }
            enabled?: { _eq: boolean }
            rule?: { _in: string[] }
            /** The one filter for a rule that is too large. */
            _or?: readonly unknown[]
        },
        { id: { _gte: string; _lte: string } },
    ]
}

interface Aggregate {
    where: Part | { id: { _eq: string } }
    groupBy?: readonly string[]
}

interface Faults {
    /** The delete of the secret of this rule always fails. */
    secretOf?: number
    /** The delete of each secret fails. */
    areAllStuck?: boolean
    secretsOfRule?: number
    /** This rule is above the limits of a save. */
    tooLarge?: number
    isNoticeBroken?: boolean
}

/** A deleted user with `count` personal rules, each second one off, and a secret for each. Each read takes `read` ms. */
function fake(
    count: number,
    read: number,
    { secretOf, areAllStuck, secretsOfRule = 1, tooLarge, isNoticeBroken }: Faults = {}
) {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    const idOf = (index: number, kind: string) => `${String(index).padStart(25, '0')}${kind}`
    const rules = new Map<string, boolean>()
    const secrets = new Map<string, string>()
    for (let index = 0; index < count; index++) {
        const id = idOf(index, 'A')
        rules.set(id, index % 2 === 0)
        for (const kind of ['B', 'C', 'D'].slice(0, secretsOfRule))
            secrets.set(idOf(index, kind), id)
    }
    const wheres: Part['_and'][0][] = []
    const user = aggregateUsers(() => [{ id: 'ada', name: 'Ada', deleted: true }])
    const aggregate = async (collection: string, query: Aggregate) => {
        now += read
        if (collection === 'users') return user(collection, query as never)
        const { where, groupBy } = query
        // The size of one rule
        if (!('_and' in where)) return [{ group: [], values: { size: 9_000_000 } }]
        const [given, part] = where._and
        if (collection === 'core/rules') wheres.push(given)
        const isFound = (id: string) =>
            (given._or === undefined || (tooLarge !== undefined && id === idOf(tooLarge, 'A'))) &&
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
            const isStuck = ({ id }: { id: string }) => id === idOf(secretOf ?? -1, 'B')
            if (areAllStuck || parts.some(isStuck)) throw new Error('stuck')
            for (const { id } of parts) secrets.delete(id)
        },
        update: async (_collection: string, id: string) => void rules.set(id, false),
    }
    const db = {
        aggregate,
        transaction: (work: (handle: typeof tx) => unknown) => work(tx),
    }
    const jobs: DeletedOwnerPayload[] = [{ user: 'ada' }]
    const kv = new Map<string, unknown>()
    const server = {
        jobs: {
            enqueue: async (_name: string, payload: DeletedOwnerPayload) => jobs.push(payload),
        },
        kv: {
            get: async (key: string) => kv.get(key) ?? null,
            set: async (key: string, value: unknown) => kv.set(key, value),
        },
        log: { warn: vi.fn(), error: vi.fn() },
        notify: {
            notifyAdministrators: async () => {
                if (isNoticeBroken) throw new Error('no notice')
            },
        },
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
    return { jobs, rules, secrets, kv, run, start, wheres, log: server.log }
}

const isAnyOn = (rules: Map<string, boolean>) => [...rules.values()].some(isOn => isOn)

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

test('a secret that cannot go keeps no other secret and no rule', async () => {
    const { rules, secrets, kv, run } = fake(500, 1, { secretOf: 0 })
    await expect(run({ user: 'ada' })).rejects.toThrow('stuck')
    expect(secrets.size).toBe(1)
    expect(isAnyOn(rules)).toBe(false)
    // So the check tells the administrators
    expect(kv.size).toBe(0)
})

test('with a secret that cannot go and more work than one job, the next jobs do the rest', async () => {
    const { jobs, rules, secrets, kv, run } = fake(500, 6_000, { secretOf: 0 })
    for (let count = 0; jobs.length > 0; count++) {
        expect(count).toBeLessThan(300)
        await run(jobs.shift() as DeletedOwnerPayload)
    }
    expect(secrets.size).toBe(1)
    expect(isAnyOn(rules)).toBe(false)
    expect(kv.size).toBe(0)
})

// The place is only after a full part of the rules. With three secrets for each rule, the time ends in such a part
test('a job that could delete nothing fails, and starts no other job with the same place', async () => {
    const { jobs, secrets, kv, run } = fake(500, 6_000, { areAllStuck: true, secretsOfRule: 3 })
    await expect(run(jobs.shift() as DeletedOwnerPayload)).rejects.toThrow('stuck')
    expect(jobs).toEqual([])
    expect(secrets.size).toBe(1_500)
    expect(kv.size).toBe(0)
})

test('a job that could delete nothing but came to the end of a part starts the next one', async () => {
    const { jobs, rules, secrets, kv, run } = fake(500, 6_000, { areAllStuck: true })
    for (let count = 0; jobs.length > 0; count++) {
        expect(count).toBeLessThan(300)
        await run(jobs.shift() as DeletedOwnerPayload)
    }
    expect(secrets.size).toBe(500)
    expect(isAnyOn(rules)).toBe(false)
    expect(kv.size).toBe(0)
})

test('with one stuck secret in a part that needs more than one job, the next jobs do the rest', async () => {
    const { jobs, rules, secrets, kv, run } = fake(500, 6_000, { secretOf: 0, secretsOfRule: 3 })
    for (let count = 0; jobs.length > 0; count++) {
        expect(count).toBeLessThan(300)
        await run(jobs.shift() as DeletedOwnerPayload)
    }
    expect(secrets.size).toBe(1)
    expect(isAnyOn(rules)).toBe(false)
    expect(kv.size).toBe(0)
})

test('a rule that is too large to turn off is no part of the work of a job', async () => {
    const { jobs, rules, kv, run, log } = fake(10, 6_000, { tooLarge: 0 })
    for (let count = 0; jobs.length > 0; count++) {
        expect(count).toBeLessThan(30)
        await run(jobs.shift() as DeletedOwnerPayload)
    }
    expect([...rules.values()].filter(isOn => isOn)).toHaveLength(1)
    expect(kv.size).toBe(1)
    expect(log.error).toHaveBeenCalledTimes(1)
})

test('a notice that fails does not stop the work of the check', async () => {
    const { jobs, rules, secrets, kv, run, log } = fake(500, 1, { isNoticeBroken: true })
    jobs.length = 0
    await run({ user: 'ada', check: 1 })
    expect(log.error).toHaveBeenCalledWith(
        'automation.deleted_owner',
        'the administrators were not told',
        { user: 'ada', check: 1, error: 'Error' }
    )
    // Also the next check is there
    expect(jobs).toEqual([{ user: 'ada', check: 2 }])
    expect(secrets.size).toBe(0)
    expect(isAnyOn(rules)).toBe(false)
    expect(kv.size).toBe(1)
})

test('a notice that fails is tried again when the work did not end', async () => {
    const { run } = fake(500, 6_000, { isNoticeBroken: true })
    await expect(run({ user: 'ada', check: 1 })).rejects.toThrow('no notice')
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
