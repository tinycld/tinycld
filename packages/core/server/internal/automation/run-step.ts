// The job that runs one action of a run. The result, the end of the run and the next step are one transaction, so the
// runs of one event keep their order and a job that runs again repeats no step.

import type { Db, Tx } from 'ferrobase:server'
import { dropClaim } from '@tinycld/core/server/internal/automation/budget'
import { findTrigger, sendOf } from '@tinycld/core/server/internal/automation/entries'
import { recordOfRun, tellRunEnded } from '@tinycld/core/server/internal/automation/evaluate-rule'
import { countFailure, isFailed } from '@tinycld/core/server/internal/automation/failed-runs'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { type Actor, runActor } from '@tinycld/core/server/internal/automation/owner'
import { type PlannedStep, runAction } from '@tinycld/core/server/internal/automation/run-action'
import { boundedResult } from '@tinycld/core/server/internal/automation/run-bounds'
import {
    type ActionResult,
    planOf,
    RULE_OFF,
    type Rule,
    type Run,
    type RunPlan,
    resultsOf,
    STEP_JOB,
    type StepPayload,
    visibleRecord,
} from '@tinycld/core/server/internal/automation/runs'
import type { RuleActionItem } from '@tinycld/core/shared/internal/lib/automation/api'

/** The attempt that does not run the action again. The run goes on with its next action. */
const LAST_OF_ACTION = 5
/** One more, for a run that no attempt could go on with: it ends the run, and reads nothing that can be large. */
export const STEP_ATTEMPTS = LAST_OF_ACTION + 1
// An action can do its work and then lose its result, so no text says that it was not done
const NO_END = 'The action did not end. It is not known if it was done.'
const NOT_FINISHED =
    'The server could not finish this run. It is not known if the last action was done.'

/** The owner at the event, when the rule may still run. */
async function actorOf(rule: Rule, { owner, evenIfOff }: RunPlan, db: Db) {
    if (!rule.enabled && !evenIfOff) return { refused: RULE_OFF }
    return runActor(db, rule, owner)
}

// Longer than all the attempts of a step
const STARTED_TTL_MS = 60 * 60 * 1000

/**
 * Starts the run after the first one. When a rule is deleted, its run cannot say that it started the next one, and two
 * jobs can see that the run is gone. So a mark in the same transaction says it.
 */
async function startNextRun([runId, ...runIds]: readonly string[], { jobs, kv }: EngineServer) {
    if (runIds.length === 0) return
    const options = { ifAbsent: true, ttl: STARTED_TTL_MS }
    if (!(await kv.set(`after-run:${runId}`, true, options))) return
    const step: StepPayload = { runIds, action: 0 }
    await jobs.enqueue(STEP_JOB, step)
}

/** Says that a step has its result, for `endUnread`: the results themselves can be too large to read. */
const doneKey = (runId: string, action: number) => `step-done:${runId}:${action}`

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

/** Writes the result of a step. It gives the end of the run, or null when the run goes on or has this result. */
async function finishStep(
    tx: Tx,
    payload: StepPayload,
    runId: string,
    result: ActionResult,
    server: EngineServer
): Promise<End | null> {
    const { runIds, action } = payload
    const open = await openRun(tx, payload, runId, server)
    if (open === null) return null
    const { run, plan } = open
    const before = resultsOf(run)
    const results = [...before, boundedResult(before, result)]
    if (results.length < plan.actions.length) {
        await tx.update('core/rule_runs', runId, { results })
        await server.kv.set(doneKey(runId, action), true, { ttl: STARTED_TTL_MS })
        const next: StepPayload = { runIds, action: action + 1 }
        await server.jobs.enqueue(STEP_JOB, next)
        return null
    }
    const end = { results, error: null }
    await endRun(tx, payload, run, end, server)
    const rule = await tx.get('core/rules', run.rule)
    // The end of a run of an earlier owner says nothing about the rule of the new one
    if (rule?.owner === plan.owner) await countFailure(tx, rule, results, server)
    return end
}

/** Ends a run that must not go on. */
async function refuseStep(
    tx: Tx,
    payload: StepPayload,
    runId: string,
    error: string,
    server: EngineServer
): Promise<End | null> {
    const open = await openRun(tx, payload, runId, server)
    if (open === null) return null
    const end = { results: resultsOf(open.run), error }
    await endRun(tx, payload, open.run, end, server)
    return end
}

/**
 * Ends a run whose step failed in each attempt, and starts the next one. An attempt that has not enough memory ends with
 * no error that code can catch, and a large run or rule gives each attempt this end. So it reads neither of them, and
 * the failure does not count for the rule.
 */
async function endUnread(
    { runIds, action }: StepPayload,
    runId: string,
    db: Db,
    server: EngineServer
) {
    // Before the write: when it fails too, this line is all that says it, until `endLostRuns` ends the run
    server.log.error('automation.step', 'a run could not go on', { runId, action })
    await db.transaction(
        async tx => {
            const [found] = await tx.aggregate('core/rule_runs', {
                where: { id: { _eq: runId } },
                groupBy: ['finished_at'],
                measures: [{ fn: 'count', as: 'runs' }],
            })
            // The rule was deleted, and its runs with it. The other rules of the event go on.
            if (found === undefined) return startNextRun(runIds, server)
            const isEnded = found.group[0] !== null
            if (isEnded || (await server.kv.get(doneKey(runId, action))) !== null) return
            await tx.update('core/rule_runs', runId, {
                error: NOT_FINISHED,
                run_plan: null,
                finished_at: Date.now(),
            })
            await dropClaim(server.kv, { runId, index: action })
            await startNextRun(runIds, server)
        },
        { key: `step-end-${runId}-${action}` }
    )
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
        depth: plan.depth,
        db,
        server,
        isOpen: tx => isStepOpen(tx, run.id, index),
        finish,
    }
}

async function tellEnd({ results, error }: End, run: Run, rule: Rule, server: EngineServer) {
    const plan = planOf(run)
    const trigger = plan && findTrigger(plan.trigger)
    if (!plan || !trigger) return
    const record = await recordOfRun(trigger, run, visibleRecord(run, plan))
    const failed = error !== null || results.some(isFailed)
    await tellRunEnded(trigger, rule, { matched: true, error, failed, record }, server)
}

/** `attempt` is 1 for the first time that the job runs. */
export async function runStep(
    payload: StepPayload,
    attempt: number,
    db: Db,
    server: EngineServer
): Promise<void> {
    const { runIds, action: index } = payload
    const [runId] = runIds
    if (runId === undefined) return
    if (attempt >= STEP_ATTEMPTS) return endUnread(payload, runId, db, server)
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

    const ends: End[] = []
    const keep = (end: End | null) => {
        if (end !== null) ends.push(end)
    }
    const key = `step-${runId}-${index}`
    const actor = await actorOf(rule, plan, db)
    if ('refused' in actor) {
        await db.transaction(
            async tx => keep(await refuseStep(tx, payload, runId, actor.refused, server)),
            { key }
        )
    } else {
        const planned = { rule, run, plan, action }
        const step = plannedStep(planned, actor, db, server, async (tx, result) =>
            keep(await finishStep(tx, payload, runId, result, server))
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
    // The last one: a transaction that called `finish` can roll back, and then `finish` runs again
    const end = ends.at(-1)
    if (end !== undefined) await tellEnd(end, run, rule, server)
}
