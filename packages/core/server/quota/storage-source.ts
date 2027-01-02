import type { AggregateDb } from 'ferrobase:server'
import { idPagesOf } from '@tinycld/core/server/internal/ids'
import {
    type Correction,
    OWNERS_PER_READ,
    type RecountDb,
    recountOwners,
    recountTotal,
} from '@tinycld/core/server/internal/quota/recount'
import {
    type BytesDb,
    type Change,
    type CounterDb,
    countChanges,
    isStorageFull,
    type LogLine,
    type StorageSource,
} from '@tinycld/core/server/internal/quota/usage'

export type { BytesDb, StorageSource }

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
                readonly db: AggregateDb & {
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

/** The code and the reason of an error of Ferrobase name the limit that ended the write. */
const causeOf = (error: unknown) => ({
    error: String(error),
    code: error instanceof Error && 'code' in error ? error.code : undefined,
    reason: error instanceof Error && 'reason' in error ? error.reason : undefined,
})

/**
 * Counts the bytes of the package, and refuses a write that passes the storage limit of the organization or of the
 * owner. A collection of a peer is only counted, and only at the recount: no write of it is refused. Call it one time in the server entry of the package, with all its sources:
 * `registerStorageSources({ cron, hooks, jobs, log, reject }, [{ package: 'widgets', collection: 'widgets/files', sizeField: 'size', ownerField: 'owner' }])`.
 */
export function registerStorageSources(
    own: StorageServer,
    sources: readonly [StorageSource, ...StorageSource[]]
): void {
    const pkg = sources[0].package
    let hasPeerSource = false
    for (const source of sources) {
        // The counters and the recount of one call are those of one package. Core cannot check that `package` is the
        // name of the calling package, and a wrong name makes the recount of one package overwrite the counters of
        // another. The prefix of `collection` does not tell: it can be a peer
        if (source.package !== pkg) {
            throw new Error(
                `the storage source ${source.collection} of ${source.package} is not of the package ${pkg}`
            )
        }
        // A hook on a collection of a peer runs in the writes of the peer. When it refuses or fails, so does that write,
        // and a mail server then refuses an incoming mail. So only the recount counts a peer
        const isOfPeer = !source.collection.startsWith(`${pkg}/`)
        if (source.bytesByUser && source.ownerField !== undefined) {
            throw new Error(
                `the storage source ${source.collection} has both ownerField and bytesByUser`
            )
        }
        // The hooks count an own collection from `ownerField`, and cannot ask the function
        if (source.bytesByUser && !isOfPeer) {
            throw new Error(
                `the storage source ${source.collection} has bytesByUser, which is only for a collection of a peer`
            )
        }
        if (isOfPeer) {
            hasPeerSource = true
            continue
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
        // With a peer source a difference is normal, because no hook counts the peer
        if (hasPeerSource || corrections.length === 0) return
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
        // Only the ids, and before the transactions: a user can write a very large text in the own row
        for await (const ids of idPagesOf(db, 'users', { size: OWNERS_PER_READ })) {
            // The next run can find other users, and then other pages. With both ends in the key, it skips a page only
            // when no user of it can be missed: one who came between the two ends has a counter that is right for the own collections. The bytes of a peer come at the next recount. The hook
            // counts a file that comes after the page. Only the raw SQL and the writes of a peer of that time are not in the
            // counter of the user, until the next recount. The key has at most 64 characters, so it does not have the name
            // of the job.
            const key = `owners-${ids[0]}-${ids[ids.length - 1]}`
            report(await runPart(key, tx => recountOwners(tx, pkg, sources, ids)))
        }
        // Last, because it reads each row: when it is too slow, the counters of the users are right
        report(await runPart(`${RECOUNT}-total`, tx => recountTotal(tx, pkg, sources)))
    })
    // A counter is one number for all sources of the package, so a recount sums all of them, also each hour
    own.cron.schedule(RECOUNT, hasPeerSource ? '10 * * * *' : '10 4 * * *', RECOUNT)
}
