// A row of `core/classifier_requests` for each user who waits for a result, and the job for these rows.

import type { BatchOperation, Tx } from 'ferrobase:server'
import { findSource, fromCore } from '@tinycld/core/server/internal/classifier/entries'
import { LONGEST_WAIT_MS, MOST_USERS } from '@tinycld/core/server/internal/classifier/limits'

export interface ClassificationRequest {
    /** The name of the package, as in `provideClassification`. */
    app: string
    /** The address of the collection, such as `widgets/orders`. It must be one of the package. */
    collection: string
    recordId: string
    /** The ids of all the users who get a result for the record, 1 to 50. A user two times counts once. */
    users: readonly string[]
    /** The package shows the result and does nothing else with it. */
    preview?: boolean
}

/**
 * Asks for a classification of a record, in a transaction of the package. `tx` needs full authority. It is the `db` of a
 * `before` or a `beforeCommit` hook, or that of `db.transaction` in an `after` hook, a job, or a route with `ctx.admin.db`.
 * When the transaction is undone, nothing starts.
 *
 * Do not give the `db` of a job, an `after` hook or a route itself: its type fits, but it is no transaction. A stop of the
 * server between the writes then leaves a request with no job, and the user gets `interrupted` one or two days later.
 *
 * All the `beforeCommit` hooks of one collection have 100 ms together, also for a write of many records. So for many old
 * records, use a job with a transaction for each record.
 *
 * Give all the users of a record in one call: users with the same labels and the same texts then share one request to the
 * provider. Only a record with more than 50 users needs more calls. A user who waits for a result of the record already is
 * not asked for again, and gets one result. It can come from the texts before a change of the record.
 *
 * It throws for a package with no source, for a collection of another package, for no user and for more than 50.
 */
export async function requestClassification(
    tx: Tx,
    { app, collection, recordId, users: given, preview = false }: ClassificationRequest
): Promise<void> {
    if (findSource(app) === undefined) throw new Error(`classifier: ${app} gave no source`)
    if (!collection.startsWith(`${app}/`)) {
        throw new Error(
            `classifier: ${app} asks for a record of ${collection}, which is not its collection`
        )
    }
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
        fields: ['user', 'created', 'preview'],
        // At most one row for each user
        limit: MOST_USERS,
    })
    const now = Date.now()
    const rows = new Map(waiting.map(row => [row.user, row]))
    const address = 'core/classifier_requests'
    const { newId, start } = fromCore()
    const added: string[] = []
    const writes = users.flatMap((user): BatchOperation[] => {
        const row = rows.get(user)
        if (row === undefined || row.created <= now - LONGEST_WAIT_MS) {
            const id = newId()
            added.push(id)
            const values = { app, collection, record_id: recordId, user, preview, created: now }
            const create = { create: address, record: { id, ...values } } as const
            return row === undefined ? [create] : [{ delete: address, id: row.id }, create]
        }
        // The request that acts must not get lost in one that only shows
        return row.preview && !preview ? [{ update: address, id: row.id, set: { preview } }] : []
    })
    // One call: the transaction of the package has 1 s for all its work
    if (writes.length > 0) await tx.batch(writes)
    // One job for all of them, because they can share a request to the provider
    if (added.length > 0) await start({ app, collection, recordId }, added)
}
