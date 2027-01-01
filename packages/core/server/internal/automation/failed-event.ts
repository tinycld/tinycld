// The job that writes in the history that a rule did not run for an event. It is a job of its own: it has its own
// attempts, so the other rules of the event do not wait for it, and one failed write does not lose the error.

import type { Db, Tx } from 'ferrobase:server'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    accessOf,
    countFailedEvaluation,
    ended,
    evaluatedValues,
    type Subject,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import type { EngineServer, EventChange } from '@tinycld/core/server/internal/automation/on-changes'
import { headOf } from '@tinycld/core/server/internal/automation/rule-reads'
import { packageOfTrigger, TOO_SLOW } from '@tinycld/core/server/internal/automation/runs'

export const FAILED_EVENT_JOB = 'automation-failed-event'
export const FAILED_EVENT_ATTEMPTS = 5

const ERRORS = {
    rule: 'The server could not finish this rule in time.',
    // The rule is not large, and the record is (`LARGE_RECORD`)
    record: 'The server could not run this rule for this item. The item can be too large. This does not count as a failure of the rule.',
    server: TOO_SLOW,
}

type FailedChange = Pick<EventChange, 'id' | 'collection' | 'operation' | 'changed' | 'cutFields'>

export interface FailedEventPayload {
    triggerRef: string
    /** With no value of the record. */
    change: FailedChange
    ruleId: string
    /** The person of a personal rule, to whom the event belongs. */
    owner: string | null
    /** Only `rule` counts as a failure of the rule. */
    error: keyof typeof ERRORS
    firedAt: number
}

/** What says if the owner of a rule may hear of the event. It has no value of the record. */
export const failedSubject = (
    trigger: Subject['trigger'],
    { id, operation, changed, cutFields }: FailedChange,
    owners: ReadonlySet<string>
): Subject => ({
    trigger,
    record: { id },
    isDeleted: operation === 'delete',
    changed,
    owners,
    depth: 0,
    evenIfOff: false,
    isTooLarge: cutFields !== undefined,
})

/** Writes a run that ended with this error and did not start. */
export const createFailedRun = (
    tx: Tx,
    { ruleId, triggerRef }: { ruleId: string; triggerRef: string },
    { id, collection }: FailedChange,
    firedAt: number,
    error: string
) =>
    tx.create('core/rule_runs', {
        rule: ruleId,
        trigger_pkg: packageOfTrigger(triggerRef),
        fired_at: firedAt,
        results: [],
        collection,
        record_id: id,
        ...evaluatedValues(ended({ error })),
    })

/** It is safe to run again. `attempt` is 1 for the first time that it runs. */
export async function writeFailedEvent(
    { triggerRef, change, ruleId, owner, error, firedAt }: FailedEventPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const ids = { trigger: triggerRef, record: change.id, ruleId }
    const trigger = findTrigger(triggerRef)
    if (trigger === undefined) {
        // Nothing can say any more who may hear of the record
        server.log.warn('automation.dispatch', 'the trigger of a failed event is gone', ids)
        return
    }
    const subject = failedSubject(trigger, change, new Set(owner === null ? [] : [owner]))
    const write = async (tx: Tx) => {
        await createFailedRun(tx, { ruleId, triggerRef }, change, firedAt, ERRORS[error])
        if (error !== 'rule') return
        await countFailedEvaluation(tx, ruleId, ended({ isFailure: true }), server)
    }
    try {
        const rule = await headOf(db, ruleId)
        // Also a run with an error tells the owner about the record
        if (rule === null || (await accessOf(rule, subject, db)) === null) return
        await db.transaction(write, { key: 'write-the-failed-run' })
    } catch (error) {
        if (attempt >= FAILED_EVENT_ATTEMPTS) {
            // No attempt comes after this one, so this line is all that says it
            server.log.error('automation.dispatch', 'the error of a rule is not in its history', {
                ...ids,
                ...kindOfError(error),
            })
        }
        throw error
    }
}
