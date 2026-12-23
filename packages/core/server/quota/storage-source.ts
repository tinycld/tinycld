import {
    type Correction,
    type RecountDb,
    recountOwners,
    recountTotal,
} from '@tinycld/core/server/internal/quota/recount'
import {
    type Change,
    type CounterDb,
    countChanges,
    type LogLine,
    type StorageSource,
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
                readonly db: {
                    transaction<T>(
                        run: (tx: RecountDb) => Promise<T>,
                        options: { readonly key: string }
                    ): Promise<T>
                }
                readonly job: { readonly attempt: number }
            }) => Promise<void>
        ): void
    }
    cron: { schedule(name: string, spec: string, job: string): void }
    log: { warn: LogLine; error: LogLine }
    reject(code: string, message: string, options: { readonly field: string }): Error
}

const RECOUNT = 'storage-recount'
// The data of a log line has at most 8 KiB
const LOGGED_CORRECTIONS = 20

const isStorageFull = (error: unknown): error is Error =>
    error instanceof Error && 'reason' in error && error.reason === 'storage_full'

/** The code and the reason of an error of Ferrobase name the limit that ended the write. */
const causeOf = (error: unknown) => ({
    error: String(error),
    code: error instanceof Error && 'code' in error ? error.code : undefined,
    reason: error instanceof Error && 'reason' in error ? error.reason : undefined,
})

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
    const report = (corrections: Correction[]) => {
        if (corrections.length === 0) return
        own.log.warn('quota.recount', 'the recount corrected counters of the storage', {
            package: pkg,
            count: corrections.length,
            corrections: corrections.slice(0, LOGGED_CORRECTIONS),
        })
    }
    own.jobs.define(RECOUNT, async ({ db, job }) => {
        // The server cuts a run at its limits of time and memory, and then the `catch` below does not run
        if (job.attempt > 1) {
            own.log.error(
                'quota.recount',
                'the run before this one of the recount of the storage did not end well',
                { package: pkg, attempt: job.attempt }
            )
        }
        // With a key of its own, a job that runs again skips each part that is done
        const runPart = async <T>(key: string, run: (tx: RecountDb) => Promise<T>) => {
            try {
                return await db.transaction(run, { key })
            } catch (error) {
                own.log.error('quota.recount', 'a recount of the storage failed', {
                    package: pkg,
                    part: key,
                    attempt: job.attempt,
                    ...causeOf(error),
                })
                // The job system runs the job again
                throw error
            }
        }
        let after: string | null = ''
        while (after !== null) {
            const from: string = after
            const part = await runPart(`${RECOUNT}-owners-${from}`, tx =>
                recountOwners(tx, pkg, sources, from)
            )
            report(part.corrections)
            after = part.last
        }
        // Last, because it reads each row: when it is too slow, the counters of the users are right
        report(await runPart(`${RECOUNT}-total`, tx => recountTotal(tx, pkg, sources)))
    })
    own.cron.schedule(RECOUNT, '10 4 * * *', RECOUNT)
}
