// The job that writes in the history that a rule did not run for an event. It is a job of its own: it has its own
// attempts, so the other rules of the event do not wait for it, and one failed write does not lose the error.

import type { Db } from 'ferrobase:server'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import {
    accessOf,
    countFailedEvaluation,
    ended,
    evaluatedValues,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import type { EngineServer, EventChange } from '@tinycld/core/server/internal/automation/on-changes'

export const FAILED_EVENT_JOB = 'automation-failed-event'
export const FAILED_EVENT_ATTEMPTS = 5
/** The most rules of one job. Each one has a transaction. */
export const MAX_FAILED_RULES = 50

const ERRORS = {
    rule: 'The server could not finish this rule in time.',
    event: 'The server could not find out if this event is for this rule.',
}

export interface FailedEventPayload {
    triggerRef: string
    /** With no value of the record. */
    change: Pick<EventChange, 'id' | 'collection' | 'operation' | 'changed'>
    ruleIds: string[]
    /** The person of personal rules, to whom the event belongs. */
    owner: string | null
    error: keyof typeof ERRORS
    /** Only when the rule has the fault: then it counts for the rule. */
    isFailure: boolean
    firedAt: number
}

/** It is safe to run again. `attempt` is 1 for the first time that it runs. */
export async function writeFailedEvent(
    payload: FailedEventPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const { triggerRef, change, owner, error, isFailure, firedAt } = payload
    const ids = { trigger: triggerRef, record: change.id }
    const trigger = findTrigger(triggerRef)
    if (trigger === undefined) {
        // Nothing can say any more who may hear of the record
        const { ruleIds } = payload
        server.log.warn('automation.dispatch', 'the trigger of a failed event is gone', {
            ...ids,
            ruleIds,
        })
        return
    }
    const subject = {
        trigger,
        record: { id: change.id },
        isDeleted: change.operation === 'delete',
        changed: change.changed,
        owners: new Set(owner === null ? [] : [owner]),
        depth: 0,
        evenIfOff: false,
    }
    const run = ended({ error: ERRORS[error], ...(isFailure && { isFailure }) })

    async function write(ruleId: string) {
        const rule = await db.get('core/rules', ruleId)
        // Also a run with an error tells the owner about the record
        if (rule === null || (await accessOf(rule, subject, db)) === null) return
        await db.transaction(
            async tx => {
                await tx.create('core/rule_runs', {
                    rule: ruleId,
                    fired_at: firedAt,
                    results: [],
                    collection: change.collection,
                    record_id: change.id,
                    ...evaluatedValues(run),
                })
                await countFailedEvaluation(tx, ruleId, run, server)
            },
            { key: `failed-run-of-${ruleId}` }
        )
    }

    let failure: { error: unknown } | undefined
    for (const ruleId of payload.ruleIds) {
        try {
            await write(ruleId)
        } catch (error) {
            failure ??= { error }
            if (attempt < FAILED_EVENT_ATTEMPTS) continue
            // No attempt comes after this one, so this line is all that says it
            server.log.error('automation.dispatch', 'the error of a rule is not in its history', {
                ...ids,
                ruleId,
                ...kindOfError(error),
            })
        }
    }
    if (failure) throw failure.error
}
