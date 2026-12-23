// A row of `core/classifier_requests` for each user who waits for a result. A package cannot start a job of core, so the
// hook of core on this collection does it.

import type { BatchOperation, Tx } from 'ferrobase:server'
import { findSource } from '@tinycld/core/server/internal/classifier/entries'
import { MOST_USERS } from '@tinycld/core/server/internal/classifier/limits'

/** A job that failed at each run leaves its rows, and they must not block the record for ever. */
const LONGEST_WAIT_MS = 24 * 60 * 60_000

export interface ClassificationRequest {
    /** The name of the package, as in `provideClassification`. */
    app: string
    /** The address of the collection, such as `widgets/orders`. */
    collection: string
    recordId: string
    /** The ids of all the users who get a result for the record, 1 to 50. A user two times counts once. */
    users: readonly string[]
    /** The package shows the result and does nothing else with it. */
    preview?: boolean
}

/**
 * Asks for a classification of a record, in a transaction of the package. `tx` needs full authority: that of a hook, or of
 * `db.transaction` in a job or an `after` hook. When the transaction is undone, nothing starts.
 *
 * Give all the users of a record in one call: users with the same labels and the same texts then share one request to the
 * provider. Only a record with more than 50 users needs more calls. A user who waits for a result of the record already is
 * not asked for again, and gets one result.
 *
 * It throws for a package with no source, for no user and for more than 50.
 */
export async function requestClassification(
    tx: Tx,
    { app, collection, recordId, users: given, preview = false }: ClassificationRequest
): Promise<void> {
    if (findSource(app) === undefined) throw new Error(`classifier: ${app} gave no source`)
    const users = [...new Set(given)]
    if (users.length === 0 || users.length > MOST_USERS) {
        throw new Error(`classifier: ${app} asks for ${users.length} users, not 1 to ${MOST_USERS}`)
    }
    const waiting = await tx.find('core/classifier_requests', {
        where: {
            collection: { _eq: collection },
            record_id: { _eq: recordId },
            user: { _in: users },
        },
    })
    const now = Date.now()
    const rows = new Map(waiting.map(row => [row.user, row]))
    const address = 'core/classifier_requests'
    const writes = users.flatMap((user): BatchOperation[] => {
        const row = rows.get(user)
        const record = { app, collection, record_id: recordId, user, preview, created: now }
        if (row === undefined) return [{ create: address, record }]
        if (row.created <= now - LONGEST_WAIT_MS) {
            return [
                { delete: address, id: row.id },
                { create: address, record },
            ]
        }
        // The request that acts must not get lost in one that only shows
        return row.preview && !preview ? [{ update: address, id: row.id, set: { preview } }] : []
    })
    // One call: the transaction of the package has 1 s for all its work
    if (writes.length > 0) await tx.batch(writes)
}
