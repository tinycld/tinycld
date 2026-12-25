// Deletes old results of the classifier, once each day. The labels that they put on records stay.

import type { Db, jobs, log } from 'ferrobase:server'
import { isPassing } from '@tinycld/core/server/internal/automation/error-kind'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import {
    deleteAll,
    partOf,
    ROUND_WAITS,
    type Watch,
} from '@tinycld/core/server/internal/delete-parts'
import { datedPartsOf } from '@tinycld/core/server/internal/ids'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'

export const OLD_RESULTS_JOB = 'classifier-old-results'
const RESULTS = 'core/classifications'
const KEPT_TIME = 90 * 24 * 60 * 60 * 1000
/** The most rows that one transaction deletes: a transaction can take 1 s. */
const BATCH = 100

export interface OldResultsPayload {
    /** 0 or none for the job of each day. */
    round?: number
    /** In an earlier job of this round, a delete passed a limit of time. */
    hasLeft?: boolean
}

interface Server {
    jobs: Pick<typeof jobs, 'enqueue'>
    log: Pick<typeof log, 'error'>
}

export async function deleteOldResults(
    { round = 0, hasLeft: hadLeft = false }: OldResultsPayload,
    db: Db,
    { jobs, log }: Server
) {
    const end = Date.now() + JOB_TIME
    let hasLeft = hadLeft
    const logged = new Set<string>()
    const watch: Watch = {
        isLate: () => Date.now() >= end,
        onError: caught => {
            if (isPassing(caught)) hasLeft = true
            // Each text one time: a full disk gives many, and the first cause must not hide another one
            const error = String(caught)
            if (logged.has(error)) return
            logged.add(error)
            log.error('classifier.old_results', 'old classifications could not be deleted', {
                error,
            })
        },
    }

    // The date of the last result: a new one for the same record replaces it. `_gt` changes no result: with `_lt` alone,
    // SQLite with no statistics reads all rows in the order of their ids
    const old = { created: { _gt: 0, _lt: Date.now() - KEPT_TIME } }
    let hasMore = false
    try {
        const parts = datedPartsOf(db, RESULTS, old, 'created')
        hasMore = await deleteAll(db, RESULTS, parts, partOf(round, BATCH), watch, old)
    } catch (error) {
        rethrowIfMemoryEnded(error)
        watch.onError(error)
    }
    if (hasMore) {
        const next = { ...(round > 0 && { round }), ...(hasLeft && { hasLeft }) }
        await db.transaction(() => jobs.enqueue(OLD_RESULTS_JOB, next), {
            key: 'classifier-old-results-next-job',
        })
        return
    }
    const delay = ROUND_WAITS[round]
    if (!hasLeft || delay === undefined) return
    await db.transaction(() => jobs.enqueue(OLD_RESULTS_JOB, { round: round + 1 }, { delay }), {
        key: 'classifier-old-results-next-round',
    })
}
