// The job that gives a stored delivery to its source.

import { type JobContext, log, type Rec } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { findSource } from '@tinycld/core/server/internal/webhooks/entries'

export const DELIVERY_JOB = 'webhook-delivery'

/** The sender got its answer and does not send again. The waits of 12 runs are 3.4 hours together. */
export const DELIVERY_ATTEMPTS = 12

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
    let timer: ReturnType<typeof setTimeout> | undefined
    const end = new Promise<never>((_, reject) => {
        const tooLate = new DOMException('The source took too long.', 'TimeoutError')
        timer = setTimeout(() => reject(tooLate), HANDLE_LIMIT_MS)
    })
    try {
        const delivery = { event: event ?? '', body: body ?? '', id: delivery_id }
        await Promise.race([found.handle(delivery), end])
        return null
    } catch (error) {
        return kindOfError(error)
    } finally {
        clearTimeout(timer)
    }
}

export async function deliver({ payload, job, db }: JobContext<DeliveryPayload>): Promise<void> {
    const row = await db.get('core/webhook_deliveries', payload.delivery)
    // With no body, an earlier run of this job came to its end
    if (row === null || row.body === null) return
    const failure = await failureOf(row)
    if (failure !== null) {
        const { source, delivery_id: deliveryId } = row
        if (job.attempt < DELIVERY_ATTEMPTS) {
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
