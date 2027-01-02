// The job that runs one action of a run. The result, the end of the run and the next step are one transaction, so the
// runs of one event keep their order and a job that runs again repeats no step.

import type { Db, Tx } from 'ferrobase:server'
import { CLAIM_TTL_MS, dropClaim } from '@tinycld/core/server/internal/automation/budget'
import {
    startChainAfter,
    takeTurnAfter,
} from '@tinycld/core/server/internal/automation/chain-order'
import { findTrigger, sendOf } from '@tinycld/core/server/internal/automation/entries'
import { isReadTooLarge } from '@tinycld/core/server/internal/automation/error-kind'
import {
    countEnd,
    countFailure,
    isFailed,
} from '@tinycld/core/server/internal/automation/failed-runs'
import { enqueueNotices, noticeUnread } from '@tinycld/core/server/internal/automation/notices'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { type Actor, runActor } from '@tinycld/core/server/internal/automation/owner'
import { type PlannedStep, runAction } from '@tinycld/core/server/internal/automation/run-action'
import { boundedResult } from '@tinycld/core/server/internal/automation/run-bounds'
import {
    type ActionResult,
    cutFieldsOf,
    planOf,
    RULE_OFF,
    type Rule,
    type Run,
    type RunPlan,
    resultsOf,
    STEP_GUARD_JOB,
    STEP_JOB,
    type StepPayload,
    visibleRecord,
} from '@tinycld/core/server/internal/automation/runs'
import type { RuleActionItem } from '@tinycld/core/shared/internal/lib/automation/api'

/** The attempt that does not run the action again. The run goes on with its next action. */
const LAST_OF_ACTION = 5
/** One more, for a run that no attempt could go on with: it ends the run before it reads anything that can be large. */
export const STEP_ATTEMPTS = LAST_OF_ACTION + 1
// An action can do its work and then lose its result, so no text says that it was not done
const NO_END = 'The action did not end. It is not known if it was done.'
const NOT_FINISHED =
    'The server could not finish this run. It is not known if the last action was done.'

/** The owner at the event, when the rule may still run. */
async function actorOf(rule: Rule, { owner, evenIfOff, trigger }: RunPlan, db: Db) {
    if (!rule.enabled && !evenIfOff) return { refused: RULE_OFF }
    return runActor(db, rule, owner, trigger)
}

/**
 * Starts the run after the first one. After the last one, it starts the chain that waits for this one. When a rule is
 * deleted, its run cannot say that it started the next one, and two jobs can see that the run is gone. So a mark in the
 * same transaction says it.
 */
async function startNextRun([runId, ...runIds]: readonly string[], server: EngineServer) {
    if (runId === undefined) return
    if (!(await takeTurnAfter(runId, server.kv))) return
    if (runIds.length === 0) return startChainAfter(runId, server)
    const step: StepPayload = { runIds, action: 0 }
    await server.jobs.enqueue(STEP_JOB, step)
}

/** Says that a step has its result, for `endUnread`: the results themselves can be too large to read. */
const doneKey = (runId: string, action: number) => `step-done:${runId}:${action}`

/** Says that attempt 5 started. A server that cannot write, as with a full disk, leaves no mark. */
const startedKey = (runId: string, action: number) => `step-started:${runId}:${action}`

/** Says that attempt 5 ended with an error. One that has not enough memory has only the mark of its start. */
const errorKey = (runId: string, action: number) => `step-error:${runId}:${action}`

interface End {
    results: ActionResult[]
    error: string | null
}

async function endRun(
    tx: Tx,
    { runIds }: StepPayload,
    run: Run,
    { results, error }: End,
    server: EngineServer
) {
    await tx.update('core/rule_runs', run.id, {
        results,
        error,
        run_plan: null,
        finished_at: Date.now(),
    })
    await startNextRun(runIds, server)
}

/** The run in the transaction, when this step has no result yet. */
async function openRun(
    tx: Tx,
    { runIds, action }: StepPayload,
    runId: string,
    server: EngineServer
) {
    const run = await tx.get('core/rule_runs', runId)
    if (run === null) {
        // The rule was deleted since the step started, and the other rules of the event go on
        await startNextRun(runIds, server)
        return null
    }
    const plan = planOf(run)
    return plan && resultsOf(run).length === action ? { run, plan } : null
}

/** Makes the job that tells `onRun` of the trigger. Call it in the transaction that ends the run. */
async function tellEnd(
    { results, error }: End,
    run: Run,
    plan: RunPlan,
    rule: Pick<Rule, 'id' | 'name'>,
    server: EngineServer
) {
    const trigger = findTrigger(plan.trigger)
    if (!trigger) return
    const { id: runId, collection, record_id: id } = run
    const gone = { record: visibleRecord(run, plan), cutFields: cutFieldsOf(plan.fields) }
    const record = collection && id ? { collection, id, atEvent: null, gone } : null
    const failed = error !== null || results.some(isFailed)
    const limitReached = results.some(result => result.limitReached)
    const notice = { rule, runId, matched: true, failed, limitReached }
    await enqueueNotices(trigger, record, [notice], server.jobs)
}

/** Writes the result of a step, and ends the run after its last one. `named` is the rule that the step read. */
async function finishStep(
    tx: Tx,
    payload: StepPayload,
    named: Rule,
    runId: string,
    result: ActionResult,
    server: EngineServer
): Promise<void> {
    const { runIds, action } = payload
    const open = await openRun(tx, payload, runId, server)
    if (open === null) return
    const { run, plan } = open
    const before = resultsOf(run)
    const results = [...before, boundedResult(before, result)]
    if (results.length < plan.actions.length) {
        await tx.update('core/rule_runs', runId, { results })
        await server.kv.set(doneKey(runId, action), true, { ttl: CLAIM_TTL_MS })
        const next: StepPayload = { runIds, action: action + 1 }
        await server.jobs.enqueue(STEP_JOB, next)
        return
    }
    const end = { results, error: null }
    await endRun(tx, payload, run, end, server)
    await tellEnd(end, run, plan, named, server)
    const rule = await tx.get('core/rules', run.rule)
    // The end of a run of an earlier owner says nothing about the rule of the new one
    if (rule?.owner === plan.owner) await countFailure(tx, rule, results, server)
}

/** Ends a run that must not go on. */
async function refuseStep(
    tx: Tx,
    payload: StepPayload,
    named: Rule,
    runId: string,
    error: string,
    server: EngineServer
) {
    const open = await openRun(tx, payload, runId, server)
    if (open === null) return
    const end = { results: resultsOf(open.run), error }
    await endRun(tx, payload, open.run, end, server)
    await tellEnd(end, open.run, open.plan, named, server)
}

/**
 * Ends a run whose step failed in each attempt, and starts the next one. An attempt that has not enough memory ends with
 * no error that code can catch, and a large run or rule gives each attempt this end. So it reads neither of them before
 * the run has its end.
 *
 * When attempt 5 started and left no error, the end counts as a failure of the rule: else a rule that is too large would
 * take all the attempts at each event, for ever. A server that stops in attempt 5, or whose disk gets full in it, looks
 * the same, and counts one time. A disk that was full before it leaves no mark of the start, and does not count.
 */
async function endUnread(
    { runIds, action }: StepPayload,
    runId: string,
    db: Db,
    server: EngineServer
) {
    let isLogged = false
    const logEnd = () => {
        if (!isLogged) {
            server.log.error('automation.step', 'a run could not go on', { runId, action })
        }
        isLogged = true
    }
    const end = async (tx: Tx): Promise<{ failedRule: string | null }> => {
        const [found] = await tx.aggregate('core/rule_runs', {
            where: { id: { _eq: runId } },
            groupBy: ['finished_at', 'rule'],
            measures: [{ fn: 'count', as: 'runs' }],
        })
        if (found === undefined) {
            // The rule was deleted, and its runs with it. The other rules of the event go on.
            await startNextRun(runIds, server)
            return { failedRule: null }
        }
        const [finishedAt, rule] = found.group
        const isDone = (await server.kv.get(doneKey(runId, action))) !== null
        if (finishedAt !== null || isDone) return { failedRule: null }
        // Before the write, which can end this attempt too
        logEnd()
        await tx.update('core/rule_runs', runId, {
            error: NOT_FINISHED,
            run_plan: null,
            finished_at: Date.now(),
        })
        await dropClaim(server.kv, { runId, index: action })
        await startNextRun(runIds, server)
        await noticeUnread(tx, runId, server.jobs)
        const isStarted = (await server.kv.get(startedKey(runId, action))) !== null
        const hasError = (await server.kv.get(errorKey(runId, action))) !== null
        return { failedRule: isStarted && !hasError ? String(rule) : null }
    }
    try {
        const { failedRule } = await db.transaction(end, { key: `step-end-${runId}-${action}` })
        if (failedRule !== null) await countUnread(failedRule, { runId, action }, db, server)
    } catch (error) {
        // No attempt comes after this one, so this line is all that says it, until `endLostRuns` ends the run
        logEnd()
        throw error
    }
}

/** On its own: the read of the rule can fill the memory too, and the run must have its end before it. */
async function countUnread(
    ruleId: string,
    { runId, action }: { runId: string; action: number },
    db: Db,
    server: EngineServer
) {
    const count = async (tx: Tx) => {
        const rule = await tx.get('core/rules', ruleId)
        if (rule !== null) await countEnd(tx, rule, true, server)
    }
    await db.transaction(count, { key: `step-count-${runId}-${action}` })
}

/** Whether the run still waits for the result of this step. */
async function isStepOpen(tx: Tx, runId: string, index: number) {
    const run = await tx.get('core/rule_runs', runId)
    return run !== null && planOf(run) !== null && resultsOf(run).length === index
}

function plannedStep(
    { rule, run, plan, action }: { rule: Rule; run: Run; plan: RunPlan; action: RuleActionItem },
    owner: Actor,
    db: Db,
    server: EngineServer,
    finish: PlannedStep['finish']
): PlannedStep {
    const trigger = findTrigger(plan.trigger)?.trigger
    const collection = trigger && 'collection' in trigger ? trigger.collection : null
    const index = resultsOf(run).length
    return {
        runId: run.id,
        index,
        action,
        rule: { id: rule.id, name: rule.name, scope: rule.scope },
        owner,
        trigger: { ref: plan.trigger, collection },
        record: visibleRecord(run, plan),
        fields: plan.fields,
        rowSize: plan.rowSize,
        depth: plan.depth,
        db,
        server,
        isOpen: tx => isStepOpen(tx, run.id, index),
        finish,
    }
}

/**
 * No attempt comes after the last one, and the run and all that wait for it must get their end. So before all other work
 * the last attempt makes a job that does the same work with attempts of its own: a stop of the server or a failed write
 * does not take it away. It can run beside the last attempt: the writes of the two are in transactions, one after the
 * other, and the second one finds the run with its end.
 */
async function startGuard(payload: StepPayload, runId: string, db: Db, server: EngineServer) {
    const enqueue = async () => {
        await server.jobs.enqueue(STEP_GUARD_JOB, payload)
    }
    try {
        await db.transaction(enqueue, { key: `step-guard-${runId}-${payload.action}` })
    } catch (error) {
        // The attempt still does its work
        server.log.error('automation.step', 'a run has no guard', { runId, error: String(error) })
    }
}

/** The guard job of a step. */
export async function guardStep(payload: StepPayload, db: Db, server: EngineServer) {
    const [runId] = payload.runIds
    if (runId !== undefined) await endUnread(payload, runId, db, server)
}

/** `attempt` is 1 for the first time that the job runs. */
export async function runStep(
    payload: StepPayload,
    attempt: number,
    db: Db,
    server: EngineServer
): Promise<void> {
    const [runId] = payload.runIds
    if (runId === undefined) return
    if (attempt >= STEP_ATTEMPTS) {
        await startGuard(payload, runId, db, server)
        return endUnread(payload, runId, db, server)
    }
    if (attempt < LAST_OF_ACTION) return tryStep(payload, runId, attempt, db, server)
    // A server that cannot write a mark still does the attempt, and still gives the job the error of the attempt
    const mark = (key: string) =>
        server.kv.set(key, true, { ttl: CLAIM_TTL_MS }).catch(() => undefined)
    await mark(startedKey(runId, payload.action))
    try {
        await tryStep(payload, runId, attempt, db, server)
    } catch (error) {
        // A read over the byte bound of the server stands for the end of the memory: the run is too large in each try.
        // The history of the rule then shows the run with the text of `NOT_FINISHED`, and it counts as a failure, so
        // after enough of them the rule goes off and its owner gets a notice
        if (!isReadTooLarge(error)) await mark(errorKey(runId, payload.action))
        throw error
    }
}

async function tryStep(
    payload: StepPayload,
    runId: string,
    attempt: number,
    db: Db,
    server: EngineServer
): Promise<void> {
    const { runIds, action: index } = payload
    const run = await db.get('core/rule_runs', runId)
    const rule = run && (await db.get('core/rules', run.rule))
    if (!run || !rule) {
        // The rule was deleted, and its runs with it. The other rules of the event go on.
        const key = `after-deleted-${runId}`
        await db.transaction(() => startNextRun(runIds, server), { key })
        return
    }
    const plan = planOf(run)
    const action = plan?.actions[index]
    // The step has its result: the job runs again
    if (!plan || !action || resultsOf(run).length !== index) return

    const key = `step-${runId}-${index}`
    const actor = await actorOf(rule, plan, db)
    if ('refused' in actor) {
        await db.transaction(tx => refuseStep(tx, payload, rule, runId, actor.refused, server), {
            key,
        })
    } else {
        const planned = { rule, run, plan, action }
        const step = plannedStep(planned, actor, db, server, (tx, result) =>
            finishStep(tx, payload, rule, runId, result, server)
        )
        const isLast = attempt >= LAST_OF_ACTION
        if (isLast) {
            const ids = { ruleId: rule.id, runId, action: action.ref }
            server.log.error('automation.step', 'an action did not end', ids)
        }
        // An action that ends its job each time would keep its values in the row, and hold back the next rules
        const result: ActionResult = isLast
            ? { ref: action.ref, status: 'error', message: NO_END }
            : await runAction(step)
        await db.transaction(
            async tx => {
                await step.finish(tx, result)
                // The result does its work from now on
                if (sendOf(action.ref) !== undefined) await dropClaim(server.kv, step)
            },
            { key }
        )
    }
}
