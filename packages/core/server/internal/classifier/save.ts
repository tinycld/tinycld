import type { BatchOperation, Tx } from 'ferrobase:server'
import type { ClassifiedRecord } from '@tinycld/core/server/internal/classifier/entries'
import { MOST_USERS } from '@tinycld/core/server/internal/classifier/limits'
import type { ClassifyResult } from '@tinycld/core/server/internal/classifier/steps'

export interface UserResult {
    /** The id of the user who gets the result. Only this user reads it. */
    user: string
    result: ClassifyResult
    preview: boolean
}

/**
 * Saves the results of one record. Each one replaces the result that the user has for the record. `tx` needs full
 * authority. Gives the time of the rows.
 */
export async function saveClassifications(
    tx: Tx,
    { app, collection, recordId }: ClassifiedRecord & { app: string },
    results: readonly UserResult[]
): Promise<number> {
    const created = Date.now()
    const found = await tx.find('core/classifications', {
        where: {
            collection: { _eq: collection },
            record_id: { _eq: recordId },
            user: { _in: results.map(({ user }) => user) },
        },
        fields: ['user'],
        // At most one row for each user of the record
        limit: MOST_USERS,
    })
    const rows = new Map(found.map(row => [row.user, row.id]))
    // An option can be gone since the start of the step, and then the row could not be written
    const chosen = results.flatMap(({ result }) => (result.error === null ? result.option.id : []))
    const options = await tx.find('core/classifier_labels', {
        where: { id: { _in: [...new Set(chosen)] } },
        fields: ['id'],
        limit: MOST_USERS,
    })
    const isThere = new Set(options.map(({ id }) => id))

    const writes = results.map(({ user, result, preview }): BatchOperation => {
        const decision = result.error === null ? result : null
        const option = decision?.option.id ?? ''
        const values = {
            app,
            classifier_label: isThere.has(option) ? option : null,
            label_name: decision?.label ?? null,
            confidence: decision?.confidence ?? null,
            probabilities: decision?.probabilities ?? null,
            stage: decision?.stage ?? null,
            model: decision?.model ?? null,
            cost_usd: result.costUsd,
            preview,
            applied_action: null,
            error: result.error,
            created,
            // A preview does not name it, so the row keeps the time of its last real result
            ...(!preview && { real_created: created }),
        }
        const id = rows.get(user)
        if (id !== undefined) return { update: 'core/classifications', id, set: values }
        const record = { ...values, collection, record_id: recordId, user }
        return { create: 'core/classifications', record }
    })
    await tx.batch(writes)
    return created
}
