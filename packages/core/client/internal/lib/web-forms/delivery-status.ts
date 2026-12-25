import type { DeliveryRun } from '@tinycld/core/shared/internal/lib/web-forms/delivery-run'

export interface Delivery {
    delivered: number
    failed: number
    total: number
}

const NONE: Delivery = { delivered: 0, failed: 0, total: 0 }

/** The least time between two calls: many runs can end one after another. */
const CALL_GAP_MS = 1000

/** What the live count says about the runs of one rule. */
interface RuleRuns {
    rule: unknown
    count: unknown
    fired: unknown
    finished: unknown
}

/** A text that changes when the runs of one of these rules change. The count is of all forms. */
export function versionOf(rows: readonly RuleRuns[], ruleIds: readonly string[]): string {
    const wanted = new Set(ruleIds)
    return rows
        .filter(({ rule }) => wanted.has(String(rule)))
        .map(({ rule, count, fired, finished }) => `${rule}:${count}:${fired}:${finished}`)
        .sort()
        .join(' ')
}

/** How long a call waits, from the start of the last one. A fixed end, so that a row of changes holds none for ever. */
export const waitBefore = (lastStart: number, now: number) =>
    Math.max(0, lastStart + CALL_GAP_MS - now)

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
