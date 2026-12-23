import type { RecountDb } from '@tinycld/core/server/internal/quota/recount'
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
    return { define, warn, error }
}

test.each([
    ['of another package', { ...files, collection: 'other/files' }],
    ['with another name of the package', { ...files, package: 'widget' }],
])('a collection %s is an error at the load', (_case, source) => {
    expect(() => register([files, source])).toThrow(/storage/)
})

// Each transaction holds the only writer, so none is opened only to find that no users remain
test('a recount of a few users has one transaction for them and one for the total', async () => {
    const { define } = register([files])
    const users = [{ id: 'A' }, { id: 'B' }].map(user => ({ ...user, entry: '', bytes: 0 }))
    const tx: RecountDb = {
        find: (collection: string) => Promise.resolve(collection === 'users' ? users : []),
        aggregate: () => Promise.resolve([]),
        batch: () => Promise.resolve(),
    }
    const keys: string[] = []
    const transaction = <T>(run: (db: RecountDb) => Promise<T>, { key }: { key: string }) => {
        keys.push(key)
        // More would be a loop with no end
        if (keys.length > 3) throw new Error('too many transactions')
        return run(tx)
    }
    await define.mock.calls[0]?.[1]({ db: { transaction }, job: { attempt: 1 } })
    expect(keys).toEqual(['storage-recount-owners-', 'storage-recount-total'])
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
        return Promise.resolve({ corrections: [], last: null, length: 0 } as T)
    }
    await define.mock.calls[0]?.[1]({ db: { transaction }, job: { attempt } })
    expect(seen).toEqual([lines, lines])
})

test('a recount that fails logs the part and the cause, and fails the job', async () => {
    const { define, error } = register([files])
    const cause = Object.assign(new Error('the transaction has ended'), {
        code: 'transaction_closed',
        reason: 'db_transaction',
    })
    const transaction = <T>(_run: unknown, { key }: { key: string }) =>
        key === 'storage-recount-total'
            ? Promise.reject<T>(cause)
            : Promise.resolve({ corrections: [], last: null } as T)
    const run = define.mock.calls[0]?.[1]({ db: { transaction }, job: { attempt: 2 } })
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

test('a recount gives a warning with the difference for each part that it corrected', async () => {
    const { define, warn } = register([files])
    const ofOwner = [{ entry: 'widgets:A', stored: null, counted: 8 }]
    const ofTotal = [{ entry: 'widgets:', stored: 1, counted: 10 }]
    // The transactions are those of the engine: `storage-source.test.ts` has them
    const parts: unknown[] = [
        { corrections: ofOwner, last: 'A' },
        { corrections: [], last: null },
        ofTotal,
    ]
    const keys: string[] = []
    const transaction = <T>(_run: unknown, { key }: { key: string }) => {
        keys.push(key)
        return Promise.resolve(parts.shift() as T)
    }
    await define.mock.calls[0]?.[1]({ db: { transaction }, job: { attempt: 1 } })
    // Two parts with one key: a job that runs again would skip the second
    expect(keys).toEqual([
        'storage-recount-owners-',
        'storage-recount-owners-A',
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
