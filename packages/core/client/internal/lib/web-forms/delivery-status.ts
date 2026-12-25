import type { DeliveryRun } from '@tinycld/core/server/internal/forms/web/deliveries'

export interface Delivery {
    delivered: number
    failed: number
    total: number
}

const NONE: Delivery = { delivered: 0, failed: 0, total: 0 }

/**
 * How many destinations got each submission. A destination with no run, or with conditions that did not match, had
 * nothing to deliver, so it does not count.
 */
export function deliveriesOf(runs: readonly DeliveryRun[]): Map<string, Delivery> {
    const all = new Map<string, Delivery>()
    for (const { submission, state } of runs) {
        if (state === 'unmatched') continue
        const { delivered, failed, total } = all.get(submission) ?? NONE
        all.set(submission, {
            delivered: delivered + (state === 'delivered' ? 1 : 0),
            failed: failed + (state === 'failed' || state === 'skipped' ? 1 : 0),
            total: total + 1,
        })
    }
    return all
}
