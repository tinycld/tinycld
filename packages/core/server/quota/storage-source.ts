import { type RecountDb, recountPackage } from '@tinycld/core/server/internal/quota/recount'
import {
    type Change,
    type CounterDb,
    countChanges,
    type StorageSource,
    type Warn,
} from '@tinycld/core/server/internal/quota/usage'

export type { StorageSource }

/** The package's own objects of `ferrobase:server`. */
export interface StorageServer {
    hooks: {
        beforeCommit(
            address: string,
            run: (context: {
                readonly changes: readonly Change[]
                readonly db: CounterDb
            }) => Promise<void>
        ): void
    }
    jobs: {
        define(
            name: string,
            run: (context: {
                readonly db: { transaction<T>(run: (tx: RecountDb) => Promise<T>): Promise<T> }
            }) => Promise<void>
        ): void
    }
    cron: { schedule(name: string, spec: string, job: string): void }
    log: { warn: Warn }
    reject(code: string, message: string, options: { readonly field: string }): Error
}

const RECOUNT = 'storage-recount'
// The data of a log line has at most 8 KiB
const LOGGED_CORRECTIONS = 20

const isStorageFull = (error: unknown): error is Error =>
    error instanceof Error && 'reason' in error && error.reason === 'storage_full'

/**
 * Counts the bytes of the package, and refuses a write that passes the storage limit of the organization or of the
 * owner. Call it one time in the server entry of the package, with all its sources:
 * `registerStorageSources({ cron, hooks, jobs, log, reject }, [{ package: 'widgets', collection: 'widgets/files', sizeField: 'size', ownerField: 'owner' }])`.
 */
export function registerStorageSources(
    own: StorageServer,
    sources: readonly [StorageSource, ...StorageSource[]]
): void {
    const pkg = sources[0].package
    for (const source of sources) {
        // The recount of the other package would take these bytes away again
        if (source.package !== pkg || !source.collection.startsWith(`${pkg}/`)) {
            throw new Error(
                `the storage source ${source.collection} of ${source.package} is not of the package ${pkg}`
            )
        }
        own.hooks.beforeCommit(source.collection, async ({ changes, db }) => {
            try {
                await countChanges(db, source, changes, own.log.warn)
            } catch (error) {
                if (!isStorageFull(error)) throw error
                // Core does not know the field, and the form shows the message there
                throw own.reject('storage_full', error.message, { field: source.sizeField })
            }
        })
    }
    own.jobs.define(RECOUNT, async ({ db }) => {
        const corrections = await db.transaction(tx => recountPackage(tx, pkg, sources))
        if (corrections.length === 0) return
        own.log.warn('quota.recount', 'the recount corrected counters of the storage', {
            package: pkg,
            count: corrections.length,
            corrections: corrections.slice(0, LOGGED_CORRECTIONS),
        })
    })
    own.cron.schedule(RECOUNT, '10 4 * * *', RECOUNT)
}
