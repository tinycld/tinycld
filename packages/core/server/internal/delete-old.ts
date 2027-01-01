// The work of a daily job that deletes the rows of a collection that are older than a time.

import type { Db, jobs, log } from 'ferrobase:server'
import { isPassing, kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import {
    deleteAll,
    partOf,
    ROUND_WAITS,
    type Watch,
} from '@tinycld/core/server/internal/delete-parts'
import { datedPartsOf } from '@tinycld/core/server/internal/ids'

export interface OldRowsPayload {
    /** 0 or none for the job of each day. */
    round?: number
    /** In an earlier job of this round, a delete passed a limit of time. */
    hasLeft?: boolean
}

export interface OldRowsServer {
    jobs: Pick<typeof jobs, 'enqueue'>
    log: Pick<typeof log, 'error'>
}

/** The collection has a required date `created`, with an index that starts with it. */
export interface OldRows {
    job: string
    collection: 'core/classifications' | 'core/audit_logs'
    /** In ms. An older row goes. */
    keptTime: number
    /** The most rows that one transaction deletes. */
    batch: number
    /** The line of the log for a delete that failed. */
    failure: { context: string; message: string }
}

export async function deleteOlderRows(
    { job, collection, keptTime, batch, failure }: OldRows,
    { round = 0, hasLeft: hadLeft = false }: OldRowsPayload,
    db: Db,
    { jobs, log }: OldRowsServer
) {
    const end = Date.now() + JOB_TIME
    let hasLeft = hadLeft
    const logged = new Set<string>()
    const watch: Watch = {
        isLate: () => Date.now() >= end,
        onError: caught => {
            if (isPassing(caught)) hasLeft = true
            // Each kind one time: a full disk gives many, and the first cause must not hide another one. Not the
            // text, which can have a value of a record
            const kind = kindOfError(caught)
            const key = JSON.stringify(kind)
            if (logged.has(key)) return
            logged.add(key)
            log.error(failure.context, failure.message, kind)
        },
    }

    // `_gt` changes no result: with `_lt` alone, SQLite with no statistics reads all rows in the order of their ids
    const old = { created: { _gt: 0, _lt: Date.now() - keptTime } }
    let hasMore = false
    try {
        const parts = datedPartsOf(db, collection, old, 'created')
        hasMore = await deleteAll(db, collection, parts, partOf(round, batch), watch, old)
    } catch (error) {
        watch.onError(error)
    }
    if (hasMore) {
        const next = { ...(round > 0 && { round }), ...(hasLeft && { hasLeft }) }
        await db.transaction(() => jobs.enqueue(job, next), { key: `${job}-next-job` })
        return
    }
    const delay = ROUND_WAITS[round]
    if (!hasLeft || delay === undefined) return
    await db.transaction(() => jobs.enqueue(job, { round: round + 1 }, { delay }), {
        key: `${job}-next-round`,
    })
}
