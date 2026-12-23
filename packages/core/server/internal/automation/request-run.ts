// A run of one rule that no event starts: by hand, by a schedule, or again for a record.

import type { Db, Tx } from 'ferrobase:server'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import {
    type Evaluated,
    ended,
    evaluate,
    evaluatedValues,
    ownersOf,
    recordOfRun,
    storedRow,
    tellRunEnded,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import {
    RULE_OFF,
    type Rule,
    type Run,
    STEP_JOB,
    type StepPayload,
} from '@tinycld/core/server/internal/automation/runs'

const NOT_FOR_RECORD = 'This rule does not run for this record.'
const NO_RECORD = 'The record does not exist any more.'
const NO_TRIGGER = 'The trigger of this rule is not available.'
const NOT_STARTED = 'The run could not start.'

export const START_JOB = 'automation-start'
export const START_ATTEMPTS = 5

export interface StartPayload {
    runId: string
    depth: number
    evenIfOff: boolean
}

export interface RunRequest {
    ruleId: string
    /** Null for a run by hand or by a schedule. */
    record: { collection: string; id: string } | null
    depth: number
    /** Only for a run that a person asked for. */
    evenIfOff?: boolean
}

/**
 * Puts a run of one rule in the history, and starts it in a job. It gives the id of the run. `tx` has full authority of
 * core, which cannot read the record of another package: so the job reads it.
 */
export async function requestRun(
    tx: Tx,
    { ruleId, record, depth, evenIfOff = false }: RunRequest,
    { jobs }: Pick<EngineServer, 'jobs'>
): Promise<string> {
    const { id } = await tx.create('core/rule_runs', {
        rule: ruleId,
        fired_at: Date.now(),
        results: [],
        collection: record?.collection ?? null,
        record_id: record?.id ?? null,
    })
    const payload: StartPayload = { runId: id, depth, evenIfOff }
    await jobs.enqueue(START_JOB, payload)
    return id
}

async function evaluateRequest(
    { collection, record_id }: Run,
    rule: Rule,
    { depth, evenIfOff }: StartPayload,
    db: Db,
    server: EngineServer
): Promise<Evaluated> {
    if (!rule.enabled && !evenIfOff) return ended({ error: RULE_OFF })
    const trigger = findTrigger(rule.trigger_ref)
    if (trigger === undefined) return ended({ error: NO_TRIGGER })
    const subject = { trigger, isDeleted: false, changed: [], depth, evenIfOff }
    if (!collection || !record_id) {
        const run = await evaluate(
            rule,
            { ...subject, record: null, owners: new Set() },
            db,
            server
        )
        return run ?? ended({ error: NOT_FOR_RECORD })
    }
    // The rule can have another trigger since the person saw it
    if (!('collection' in trigger.trigger) || trigger.trigger.collection !== collection) {
        return ended({ error: NOT_FOR_RECORD })
    }
    const record = await storedRow(trigger.entry, collection, record_id)
    if (record === null) return ended({ error: NO_RECORD })
    const owners = await ownersOf(trigger, record)
    const run = await evaluate(rule, { ...subject, record, owners }, db, server)
    return run ?? ended({ error: NOT_FOR_RECORD })
}

/** An error starts the job again. At the last attempt it ends the run, which else has no end. */
async function evaluateAttempt(
    run: Run,
    rule: Rule,
    payload: StartPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    try {
        return await evaluateRequest(run, rule, payload, db, server)
    } catch (error) {
        if (attempt < START_ATTEMPTS) throw error
        server.log.error('automation.start', 'a run could not start', {
            ruleId: rule.id,
            error: String(error),
        })
        return ended({ error: NOT_STARTED })
    }
}

/** The job of `requestRun`. It is safe to run again. `attempt` is 1 for the first time that it runs. */
export async function startRequested(
    payload: StartPayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const { runId } = payload
    const run = await db.get('core/rule_runs', runId)
    const rule = run && (await db.get('core/rules', run.rule))
    if (!run || !rule) return
    const evaluated = await evaluateAttempt(run, rule, payload, attempt, db, server)
    let isWritten = false
    await db.transaction(
        async tx => {
            // The rule can go away with its runs at each moment
            const now = await tx.get('core/rule_runs', runId)
            if (!now || now.finished_at !== null || now.run_plan !== null) return
            await tx.update('core/rule_runs', runId, evaluatedValues(evaluated))
            const step: StepPayload = { runIds: [runId], action: 0 }
            if (evaluated.plan !== null) await server.jobs.enqueue(STEP_JOB, step)
            isWritten = true
        },
        { key: `start-run-${runId}` }
    )
    const trigger = findTrigger(rule.trigger_ref)
    if (!isWritten || evaluated.plan !== null || trigger === undefined) return
    const { matched, error } = evaluated
    const record = await recordOfRun(trigger, run, null)
    await tellRunEnded(trigger, rule, { matched, error, failed: error !== null, record }, server)
}
