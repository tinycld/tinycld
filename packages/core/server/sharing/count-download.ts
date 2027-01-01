// Counts one download of a share link, with the limits of the operator. This code runs with the objects of the calling
// package, so it does not reach `ferrobase:server`.

import {
    LIMITS_ANSWER,
    LIMITS_QUESTION,
} from '@tinycld/core/server/internal/sharing/limits-question'
import {
    countDownload,
    type DownloadCounters,
    type DownloadLimits,
} from '@tinycld/core/server/sharing/downloads'

/** The part of a transaction that asks core for the limits. */
export interface QuestionTx {
    create(
        collection: 'core/settings',
        record: { app: string; name: string; value: number }
    ): Promise<unknown>
}

/** The `db` of the calling package, with full authority: `ctx.admin.db`. */
export interface DownloadDb<Tx> {
    transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T>
}

/** How the package reads and writes the counters in the row of its link. */
export interface LinkCounters<Tx> {
    /** Null when the row is gone. */
    read(tx: Tx): Promise<DownloadCounters | null>
    write(tx: Tx, next: DownloadCounters): Promise<unknown>
}

/**
 * It throws when core does not give the limits: a limit that cannot be read is never "no limit". The transaction of the
 * question is always undone, so no row stays also when the hook of core is not there.
 */
async function operatorLimits<Tx extends QuestionTx>(db: DownloadDb<Tx>): Promise<DownloadLimits> {
    // Also the error of the caller when core refused nothing
    const undo = new Error('share downloads: core gave no answer to the question for the limits')
    let limits: DownloadLimits | undefined
    try {
        await db.transaction(async tx => {
            try {
                await tx.create('core/settings', { ...LIMITS_QUESTION, value: 0 })
            } catch (error) {
                const isAnswer =
                    error instanceof Error && 'reason' in error && error.reason === LIMITS_ANSWER
                if (!isAnswer) throw error
                // `countDownload` refuses a limit that is not a whole number
                limits = JSON.parse(error.message)
            }
            throw undo
        })
    } catch (error) {
        if (limits === undefined) throw error
    }
    if (limits === undefined) throw undo
    return limits
}

/**
 * Counts one download of a link, and gives false when the link has none left: answer with `downloadLimitReached()`. Call
 * it in a route, before the address of the file goes out, and outside a transaction: the read of the counters and the
 * write of the new ones are in one transaction of this function. It applies the limits of the operator. When it cannot
 * read them it throws: the route then gives a server error, the server logs it, and nothing is counted.
 */
export async function countShareDownload<Tx extends QuestionTx>(
    db: DownloadDb<Tx>,
    link: LinkCounters<Tx>
): Promise<boolean> {
    const limits = await operatorLimits(db)
    return db.transaction(async tx => {
        const counters = await link.read(tx)
        if (counters === null) return false
        const next = countDownload(counters, limits, Date.now())
        if (next === null) return false
        await link.write(tx, next)
        return true
    })
}
