import type { Correction } from '@tinycld/core/server/internal/quota/recount'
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

async function runJob(corrections: Correction[]) {
    const { define, warn } = register([files])
    const run = define.mock.calls[0]?.[1]
    // The transaction is that of the engine: `storage-source.test.ts` has it
    const transaction = <T>() => Promise.resolve(corrections as T)
    await run?.({ db: { transaction } })
    return warn.mock.calls
}

test('a recount that corrects a counter gives one warning with the difference', async () => {
    const corrections = [
        { entry: 'widgets:', stored: 1, counted: 10 },
        { entry: 'widgets:A', stored: null, counted: 8 },
    ]
    expect(await runJob(corrections)).toEqual([
        [
            'quota.recount',
            'the recount corrected counters of the storage',
            { package: 'widgets', count: 2, corrections },
        ],
    ])
    expect(await runJob([])).toEqual([])
})
