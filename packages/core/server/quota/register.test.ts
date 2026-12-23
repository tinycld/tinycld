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
    const reject = (_code: string, message: string) => new Error(message)
    registerStorageSources(
        { hooks: { beforeCommit }, jobs: { define }, cron: { schedule }, log: { warn }, reject },
        sources
    )
    return { define, warn }
}

test.each([
    ['of another package', { ...files, collection: 'other/files' }],
    ['with another name of the package', { ...files, package: 'widget' }],
])('a collection %s is an error at the load', (_case, source) => {
    expect(() => register([files, source])).toThrow(/storage/)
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
    await define.mock.calls[0]?.[1]({ db: { transaction } })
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
