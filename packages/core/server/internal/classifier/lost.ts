// Gives an end to the requests that no job works for any more, once each day.
//
// The last run of a job ends its requests with an error. When the server stops in that run, or it cannot write, the job
// does not run again. Its users would then get no result and no word of it.

import { type Db, type JobContext, jobs, log, type Rec, type Tx } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { activePersons } from '@tinycld/core/server/internal/automation/owner'
import { chunksOf, USERS_AT_ONCE } from '@tinycld/core/server/internal/classifier/chunks'
import { endRequests } from '@tinycld/core/server/internal/classifier/end'
import { findSource } from '@tinycld/core/server/internal/classifier/entries'
import { LONGEST_WAIT_MS } from '@tinycld/core/server/internal/classifier/limits'
import type { ClassifyResult } from '@tinycld/core/server/internal/classifier/steps'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'

export const LOST_JOB = 'classifier-lost-requests'
/** The requests of one job, which has 10 s. Each record has a transaction of its own, and one of them can take 1 s. */
const PAGE = 20

export interface LostPayload {
    /** The requests up to this id are done. */
    after?: string
}

type Request = Rec<'core/classifier_requests'>

/** Ends the requests for one record. `ids` can have one that a new request took the place of. */
async function endSome(tx: Tx, { app, collection, record_id: recordId }: Request, ids: string[]) {
    const rows = await tx.find('core/classifier_requests', { where: { id: { _in: ids } } })
    if (rows.length === 0) return 0
    const active = await activePersons(
        tx,
        rows.map(({ user }) => user)
    )
    const users = new Set(active.map(({ id }) => id))
    const error = findSource(app) === undefined ? 'package_gone' : 'interrupted'
    // The cost of its requests is only in the spend of the month: the job that knew it is gone
    const result: ClassifyResult = { error, costUsd: 0 }
    const results = rows.flatMap(({ id, user, preview }) =>
        users.has(user) ? [{ request: id, user, result, preview: preview ?? false }] : []
    )
    await endRequests(tx, { app, collection, recordId }, results)
    const others = rows.filter(({ user }) => !users.has(user))
    if (others.length > 0) {
        await tx.batch(others.map(({ id }) => ({ delete: 'core/classifier_requests', id })))
    }
    return rows.length
}

/**
 * Ends each request of the page. An error for one record stays in the log, and the next day tries it again. It gives the
 * errors too, so that the job can fail after all its work.
 */
async function endPage(db: Db, rows: readonly Request[]) {
    let count = 0
    const errors: unknown[] = []
    const byRecord = Map.groupBy(rows, ({ app, collection, record_id }) =>
        JSON.stringify([app, collection, record_id])
    )
    for (const ofRecord of byRecord.values()) {
        for (const some of chunksOf(ofRecord, USERS_AT_ONCE)) {
            const [row] = some
            if (row === undefined) continue
            const ids = some.map(({ id }) => id)
            try {
                const key = `classifier-lost-${row.id}`
                count += await db.transaction(tx => endSome(tx, row, ids), { key })
            } catch (error) {
                errors.push(error)
                const isMemoryEnd = error === null || error === undefined
                const text = isMemoryEnd
                    ? 'the memory of the job ended, so old classifications have no end yet'
                    : 'old classifications could not be ended'
                log.error('classifier.lost', text, { app: row.app, ...kindOfError(error) })
            }
        }
    }
    return { count, errors }
}

/** Ends one page. After a full one it starts the next job, which goes on after `after`. */
export async function endLostRequests({ payload, db }: JobContext<LostPayload>): Promise<void> {
    const { after } = payload
    const rows = await db.find('core/classifier_requests', {
        where: {
            created: { _lt: Date.now() - LONGEST_WAIT_MS },
            ...(after && { id: { _gt: after } }),
        },
        orderBy: [{ field: 'id', direction: 'asc' }],
        limit: PAGE,
    })
    const { count, errors } = await endPage(db, rows)
    if (count > 0) log.warn('classifier.lost', 'classifications had no end', { requests: count })
    if (rows.length === PAGE) {
        const next = { after: rows.at(-1)?.id } satisfies LostPayload
        const key = 'classifier-lost-next-job'
        await db.transaction(() => jobs.enqueue(LOST_JOB, next), { key })
    }
    // Last, so that one record holds back no other one. The next run finds only the requests that are left
    for (const error of errors) rethrowIfMemoryEnded(error)
}
