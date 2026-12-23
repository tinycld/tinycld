import type { Tx } from 'ferrobase:server'
import type { ClassifyResult } from '@tinycld/core/server/internal/classifier/steps'

export interface ClassificationInput {
    app: string
    /** The address of the collection, such as `widgets/orders`. */
    collection: string
    recordId: string
    /** The user who gets the result. Only this user reads it. */
    user: string
    /** The `done` of `classifyStep`. When one result is for more users, give its `costUsd` to one of them only. */
    result: ClassifyResult
    /** The package shows the result and does nothing else with it. */
    preview?: boolean
    /** What the package did with the record by itself. */
    appliedAction?: string
}

/** Saves the result. It replaces the result that this user has for the record. `tx` needs full authority. */
export async function saveClassification(tx: Tx, input: ClassificationInput): Promise<void> {
    const { app, collection, recordId, user, result, preview = false, appliedAction } = input
    const decision = result.error === null ? result : null
    // The option can be gone since the start of the classification, and then the row could not be written
    const option = decision && (await tx.get('core/classifier_labels', decision.option.id))
    const values = {
        app,
        classifier_label: option?.id ?? null,
        label_name: decision?.label ?? null,
        confidence: decision?.confidence ?? null,
        probabilities: decision?.probabilities ?? null,
        stage: decision?.stage ?? null,
        model: decision?.model ?? null,
        cost_usd: result.costUsd,
        preview,
        applied_action: appliedAction ?? null,
        error: result.error,
        created: Date.now(),
    }
    const [row] = await tx.find('core/classifications', {
        where: {
            collection: { _eq: collection },
            record_id: { _eq: recordId },
            user: { _eq: user },
        },
        limit: 1,
    })
    if (row) await tx.update('core/classifications', row.id, values)
    else {
        await tx.create('core/classifications', {
            ...values,
            collection,
            record_id: recordId,
            user,
        })
    }
}
