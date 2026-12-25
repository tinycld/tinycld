// The delete loop of the daily jobs that delete old rows.

import type { Db, Where } from 'ferrobase:server'
import type { DatedId } from '@tinycld/core/server/internal/ids'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'

/**
 * For a write that did not happen because of a limit of time. A busy server is often busy for more than one try, so the
 * next rounds have a growing wait and smaller parts. After them, the job of the next day is the last net.
 */
export const ROUND_WAITS = [1, 5, 15, 60].map(minutes => minutes * 60 * 1000)

export const partOf = (round: number, most: number) => Math.max(1, Math.floor(most / 4 ** round))

export interface Watch {
    isLate: () => boolean
    onError: (error: unknown) => void
}

/** A list and not `Address`: the types of a batch need each collection by its name. */
type Deleted = 'core/classifications' | 'core/rule_runs' | 'core/webhook_deliveries'

/**
 * Deletes the rows of the parts, which have only the ids: some large runs or bodies fill the memory of the job. True when
 * the time of the job ended before the last one, and a next job must go on.
 *
 * An error does not stop it: the same rows are the first ones each day, and those after them would stay for ever. When
 * errors took all the time, no next job goes on, because it would do the same.
 *
 * `still` is for rows that a write can make new again after the read of their ids.
 */
export async function deleteAll(
    db: Db,
    collection: Deleted,
    parts: AsyncIterable<DatedId[]>,
    size: number,
    { isLate, onError }: Watch,
    still?: object
): Promise<boolean> {
    let hasDeleted = false
    let hasFailed = false
    for await (const part of parts) {
        for (let start = 0; start < part.length; start += size) {
            if ((hasDeleted || hasFailed) && isLate()) return hasDeleted
            const ids = part.slice(start, start + size).map(({ id }) => id)
            try {
                await deleteSome(db, collection, ids, still)
                hasDeleted = true
            } catch (error) {
                rethrowIfMemoryEnded(error)
                onError(error)
                hasFailed = true
            }
        }
    }
    return false
}

function deleteSome(db: Db, collection: Deleted, ids: string[], still?: object) {
    const named = { id: { _in: ids } }
    const where = (still ? { _and: [named, still] } : named) as Where<Deleted>
    return db.transaction(
        async tx => {
            // A delete of a rule since the read took its runs too, and a delete of a row that is gone is an error
            const there = await tx.aggregate(collection, {
                where,
                groupBy: ['id'],
                measures: [{ fn: 'count', as: 'rows' }],
            })
            if (there.length === 0) return
            await tx.batch(there.map(({ group }) => ({ delete: collection, id: String(group[0]) })))
        },
        // By the first row: a job that runs again does not find the same rows, and it finds no row that is deleted
        { key: `delete-from-${ids[0]}` }
    )
}
