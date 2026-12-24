// The job that gives a stored delivery to its source.

import { type Db, type JobContext, log, type Rec } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { withinTime } from '@tinycld/core/server/internal/time-limit'
import { findSource } from '@tinycld/core/server/internal/webhooks/entries'

export const DELIVERY_JOB = 'webhook-delivery'

/** The sender got its answer and does not send again. The waits of 12 runs are 3.4 hours together. */
const LAST_OF_SOURCE = 12
/** One more, for a source that fills the memory: nothing can catch that end, so its last run writes nothing. */
export const DELIVERY_ATTEMPTS = LAST_OF_SOURCE + 1

/** The server stops a job at 10 s, and then this job could not write its end. */
const HANDLE_LIMIT_MS = 8_000

export interface DeliveryPayload {
    /** The id of the row: the body can be too large for a payload. */
    delivery: string
}

type Row = Rec<'core/webhook_deliveries'>

/** What the log may have of the failure of the source, or null when the source did its work. */
async function failureOf({ source, delivery_id, event, body }: Row) {
    const found = findSource(source)
    if (found === undefined) return { error: 'NoSource' }
    try {
        const delivery = { event: event ?? '', body: body ?? '', id: delivery_id }
        await withinTime(HANDLE_LIMIT_MS, () => found.handle(delivery))
        return null
    } catch (error) {
        return kindOfError(error)
    }
}

/** Deletes the body of a delivery that no run could end. It does not read the body and does not call the source. */
async function giveUp(id: string, db: Db) {
    const [found] = await db.aggregate('core/webhook_deliveries', {
        where: { id: { _eq: id }, body: { _is_null: false } },
        groupBy: ['source', 'delivery_id'],
        measures: [{ fn: 'count', as: 'rows' }],
    })
    if (found === undefined) return
    const [source, deliveryId] = found.group
    log.error('webhooks.deliver', 'no run of a delivery came to its end, and it is given up', {
        source,
        deliveryId,
    })
    await db.update('core/webhook_deliveries', id, { body: null })
}

export async function deliver({ payload, job, db }: JobContext<DeliveryPayload>): Promise<void> {
    if (job.attempt > LAST_OF_SOURCE) return giveUp(payload.delivery, db)
    const row = await db.get('core/webhook_deliveries', payload.delivery)
    // With no body, an earlier run of this job came to its end
    if (row === null || row.body === null) return
    const failure = await failureOf(row)
    if (failure !== null) {
        const { source, delivery_id: deliveryId } = row
        if (job.attempt < LAST_OF_SOURCE) {
            // Not the error itself: the server writes its text to the log, and it can have a part of the body
            const kind = Object.values(failure).join(' ')
            throw new Error(`the webhook source ${source} failed: ${kind}`)
        }
        log.error('webhooks.deliver', 'a delivery failed at each run and is given up', {
            source,
            deliveryId,
            ...failure,
        })
    }
    // The body can be private. The row stays, to know a repeat
    await db.update('core/webhook_deliveries', row.id, { body: null })
}
