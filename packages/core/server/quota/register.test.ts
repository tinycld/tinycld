import type { AggregateDb } from 'ferrobase:server'
import type { RecountDb } from '@tinycld/core/server/internal/quota/recount'
import type { Counter, CounterWrite } from '@tinycld/core/server/internal/quota/usage'
import {
    registerStorageSources,
    type StorageServer,
    type StorageSource,
} from '@tinycld/core/server/quota/storage-source'
import { expect, test, vi } from 'vitest'

const files: StorageSource = {
    package: 'widgets',
    collection: 'widgets/files',
    sizeField: 'size',
}

/** Registers the sources with objects that only keep what they get. */
function register(sources: [StorageSource, ...StorageSource[]]) {
    const beforeCommit = vi.fn<StorageServer['hooks']['beforeCommit']>()
    const define = vi.fn<StorageServer['jobs']['define']>()
    const schedule = vi.fn<StorageServer['cron']['schedule']>()
    const warn = vi.fn<StorageServer['log']['warn']>()
    const error = vi.fn<StorageServer['log']['error']>()
    const reject = (_code: string, message: string) => new Error(message)
    registerStorageSources(
        {
            hooks: { beforeCommit },
            jobs: { define },
            cron: { schedule },
            log: { warn, error },
            reject,
        },
        sources
    )
    return { beforeCommit, define, schedule, warn, error }
}

// The counters and the recount are those of one package
test.each([
    ['of another package', { ...files, package: 'other', collection: 'other/files' }],
    ['with another name of the package', { ...files, package: 'widget' }],
])('a source %s is an error at the load', (_case, source) => {
    expect(() => register([files, source])).toThrow(/storage/)
})

const ofPeer = { ...files, collection: 'other/files' }

const idOf = (index: number) => `01KD${String(index).padStart(22, '0')}`
const idsFrom = (start: number, count: number) =>
    Array.from({ length: count }, (_, index) => idOf(start + index))

// A hook runs in the write of the peer, and its failure would fail that write
test('a collection of a peer gets no hook', () => {
    const { beforeCommit } = register([ofPeer, files])
    expect(beforeCommit.mock.calls.map(([address]) => address)).toEqual(['widgets/files'])
})

// With no hook, only the recount counts the peer. Each hour also gives a new installation its first number soon
test.each([
    ['only own sources', [files], '10 4 * * *'],
    ['a source of a peer', [files, ofPeer], '10 * * * *'],
] as const)('the recount of %s has the schedule', (_case, sources, spec) => {
    const { schedule } = register([...sources] as [StorageSource, ...StorageSource[]])
    expect(schedule.mock.calls).toEqual([['storage-recount', spec, 'storage-recount']])
})

const byUser = (gives: Record<string, number>): StorageSource => ({
    ...ofPeer,
    bytesByUser: () => Promise.resolve(new Map(Object.entries(gives))),
})

test.each([
    ['of a collection of the package', { ...files, bytesByUser: byUser({}).bytesByUser }, /peer/],
    ['with an owner field too', { ...byUser({}), ownerField: 'owner' }, /ownerField/],
])('a source with bytesByUser %s is an error at the load', (_case, source, message) => {
    expect(() => register([source])).toThrow(message)
})

/** Runs the recount for these users. The peer holds `total` bytes, and `stored` are the counters before the run. */
async function recountWith(
    sources: [StorageSource, ...StorageSource[]],
    { users, total = 0, stored = [] }: { users: string[]; total?: number; stored?: Counter[] }
) {
    const { define, error } = register(sources)
    const writes: CounterWrite[] = []
    const tx: RecountDb = {
        find: (_collection, { where }) =>
            Promise.resolve(stored.filter(({ entry }) => where.entry._in.includes(entry))),
        aggregate: (_collection, { groupBy }) =>
            Promise.resolve(groupBy === undefined ? [{ group: [], values: { bytes: total } }] : []),
        batch: operations => {
            writes.push(...operations)
            return Promise.resolve()
        },
    }
    const transaction = <T>(run: (db: RecountDb) => Promise<T>) => run(tx)
    const db = { aggregate: aggregateOf(users), transaction }
    const run = define.mock.calls[0]?.[1]({ db, job: { attempt: 1 } })
    await run
    return { writes, error }
}

const written = (writes: readonly CounterWrite[]) =>
    Object.fromEntries(
        writes.map(write =>
            'create' in write
                ? [write.record.entry, write.record.bytes]
                : [write.id, write.set.bytes]
        )
    )

const [first, second, third] = idsFrom(1, 3) as [string, string, string]

test('bytesByUser gives the counter of each user, and the total is still the sum of the rows', async () => {
    const asked: string[][] = []
    const source: StorageSource = {
        ...ofPeer,
        bytesByUser: (_db, ids) => {
            asked.push([...ids])
            return Promise.resolve(new Map([[first, 5]]))
        },
    }
    const { writes } = await recountWith([source], { users: [first, second], total: 100 })
    expect(asked).toEqual([[first, second]])
    expect(written(writes)).toEqual({ [`widgets:${first}`]: 5, 'widgets:': 100 })
})

test('a user whom bytesByUser no longer gives goes back to 0', async () => {
    const stored = [{ id: 'counter', entry: `widgets:${second}`, bytes: 9 }]
    const { writes } = await recountWith([byUser({ [first]: 1 })], {
        users: [first, second],
        stored,
    })
    expect(written(writes)).toEqual({ [`widgets:${first}`]: 1, counter: 0 })
})

test('the bytes of bytesByUser and of another source of one user are one counter', async () => {
    const other = { ...byUser({ [first]: 2 }), collection: 'other/boxes' }
    const { writes } = await recountWith([byUser({ [first]: 1 }), other], { users: [first] })
    expect(written(writes)).toEqual({ [`widgets:${first}`]: 3 })
})

test('a counter of bytesByUser stops at the largest number', async () => {
    const { writes } = await recountWith([byUser({ [first]: 1e300 })], { users: [first] })
    expect(written(writes)).toEqual({ [`widgets:${first}`]: Number.MAX_SAFE_INTEGER })
})

test.each([
    ['a user who was not asked for', { [third]: 1 }],
    ['a number below 0', { [first]: -1 }],
    ['a number that is not whole', { [first]: 1.5 }],
    ['no number', { [first]: Number.NaN }],
    ['a number that is not finite', { [first]: Number.POSITIVE_INFINITY }],
])('bytesByUser that gives %s fails the part, and the job', async (_case, gives) => {
    const run = recountWith([byUser(gives)], { users: [first, second] })
    await expect(run).rejects.toThrow('bytesByUser of other/files')
})

/** `db.aggregate` of the job for the ids of at most 1,000 users: `idPagesOf` asks only for them. */
const aggregateOf =
    (users: readonly string[]): AggregateDb['aggregate'] =>
    async (_collection, { groupBy }) =>
        groupBy === undefined
            ? [
                  {
                      group: [],
                      values: {
                          count: users.length,
                          first: users[0] ?? null,
                          last: users.at(-1) ?? null,
                      },
                  },
              ]
            : users.map(id => ({ group: [id], values: { count: 1 } }))

// Each transaction holds the only writer, so none is opened only to find that no users remain
test('a recount of a few users has one transaction for them and one for the total', async () => {
    const { define } = register([files])
    const tx: RecountDb = {
        find: () => Promise.resolve([]),
        aggregate: () => Promise.resolve([]),
        batch: () => Promise.resolve(),
    }
    const keys: string[] = []
    const transaction = <T>(run: (db: RecountDb) => Promise<T>, { key }: { key: string }) => {
        keys.push(key)
        return run(tx)
    }
    const db = { aggregate: aggregateOf(idsFrom(1, 2)), transaction }
    await define.mock.calls[0]?.[1]({ db, job: { attempt: 1 } })
    expect(keys).toEqual([`owners-${idOf(1)}-${idOf(2)}`, 'storage-recount-total'])
})

// The server gives the stored answer of a key, and does not run the part again
test('a run that finds other users than the run before it misses none of them', async () => {
    const { define } = register([{ ...files, ownerField: 'owner' }])
    const done = new Set<string>()
    const counted = new Set<string>()
    const run = async (users: readonly string[], parts: number, attempt: number) => {
        const tx: RecountDb = {
            find: () => Promise.resolve([]),
            aggregate: (_collection, { where }) => {
                const { owner } = where
                if (owner && '_in' in owner) for (const id of owner._in) counted.add(id)
                return Promise.resolve([])
            },
            batch: () => Promise.resolve(),
        }
        let left = parts
        const transaction = async <T>(part: (db: RecountDb) => Promise<T>, given: object) => {
            const { key } = given as { key: string }
            expect(key).toMatch(/^[A-Za-z0-9_-]{16,64}$/)
            if (done.has(key)) return [] as T
            if (left === 0) throw new Error('the server stops')
            left -= 1
            const result = await part(tx)
            done.add(key)
            return result
        }
        const db = { aggregate: aggregateOf(users), transaction }
        await define.mock.calls[0]?.[1]({ db, job: { attempt } })
    }
    const users = idsFrom(1, 250)
    await expect(run(users, 1, 1)).rejects.toThrow('the server stops')
    expect(counted.size).toBe(99)
    // One of the first page is gone, so the first one of the second page is now in the first page
    const later = users.toSpliced(10, 1)
    await run(later, 10, 2)
    expect(later.filter(id => !counted.has(id))).toEqual([])
    // With the same users, nothing runs again
    await run(later, 0, 3)
})

// A run that the server cuts at its limit runs no `catch`, so only the next run can tell
test.each([
    ['the first run of a recount logs no error', 1, []],
    [
        'a later run first logs that the run before it failed',
        3,
        [
            [
                'quota.recount',
                'the run before this one of the recount of the storage did not end well',
                { package: 'widgets', attempt: 3 },
            ],
        ],
    ],
])('%s', async (_case, attempt, lines) => {
    const { define, error } = register([files])
    const seen: unknown[] = []
    const transaction = <T>() => {
        seen.push([...error.mock.calls])
        return Promise.resolve([] as T)
    }
    const db = { aggregate: aggregateOf(idsFrom(1, 1)), transaction }
    await define.mock.calls[0]?.[1]({ db, job: { attempt } })
    expect(seen).toEqual([lines, lines])
})

test('a recount that fails logs the part and the cause, and fails the job', async () => {
    const { define, error } = register([files])
    const cause = Object.assign(new Error('the transaction has ended'), {
        code: 'transaction_closed',
        reason: 'db_transaction',
    })
    const transaction = <T>(_run: unknown, { key }: { key: string }) =>
        key === 'storage-recount-total' ? Promise.reject<T>(cause) : Promise.resolve([] as T)
    const db = { aggregate: aggregateOf(idsFrom(1, 1)), transaction }
    const run = define.mock.calls[0]?.[1]({ db, job: { attempt: 2 } })
    // The job system runs it again only when the job fails
    await expect(run).rejects.toBe(cause)
    expect(error.mock.calls.slice(1)).toEqual([
        [
            'quota.recount',
            'a recount of the storage failed',
            {
                package: 'widgets',
                part: 'storage-recount-total',
                attempt: 2,
                error: 'Error: the transaction has ended',
                code: 'transaction_closed',
                reason: 'db_transaction',
            },
        ],
    ])
})

// The counter is behind each write of the peer, and a warning goes to the error reports
test('a recount with a source of a peer gives no warning for a difference', async () => {
    const { define, warn } = register([files, ofPeer])
    const corrections = [{ entry: 'widgets:', stored: 1, counted: 10 }]
    const transaction = <T>() => Promise.resolve(corrections as T)
    const db = { aggregate: aggregateOf(idsFrom(1, 1)), transaction }
    await define.mock.calls[0]?.[1]({ db, job: { attempt: 1 } })
    expect(warn.mock.calls).toEqual([])
})

test('a recount gives a warning with the difference for each part that it corrected', async () => {
    const { define, warn } = register([files])
    const ofOwner = [{ entry: 'widgets:A', stored: null, counted: 8 }]
    const ofTotal = [{ entry: 'widgets:', stored: 1, counted: 10 }]
    // The transactions are those of the engine: `storage-source.test.ts` has them
    const parts: unknown[] = [ofOwner, [], ofTotal]
    const keys: string[] = []
    const transaction = <T>(_run: unknown, { key }: { key: string }) => {
        keys.push(key)
        return Promise.resolve(parts.shift() as T)
    }
    const db = { aggregate: aggregateOf(idsFrom(1, 100)), transaction }
    await define.mock.calls[0]?.[1]({ db, job: { attempt: 1 } })
    // Two parts with one key: a job that runs again would skip the second
    expect(keys).toEqual([
        `owners-${idOf(1)}-${idOf(99)}`,
        `owners-${idOf(100)}-${idOf(100)}`,
        'storage-recount-total',
    ])
    expect(warn.mock.calls).toEqual(
        [ofOwner, ofTotal].map(corrections => [
            'quota.recount',
            'the recount corrected counters of the storage',
            { package: 'widgets', count: 1, corrections },
        ])
    )
})
