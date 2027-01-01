// A run of one rule that no event starts: by hand, by a schedule, or again for a record.

import type { Address, Db, Tx } from 'ferrobase:server'
import { findTrigger } from '@tinycld/core/server/internal/automation/entries'
import { isPassing } from '@tinycld/core/server/internal/automation/error-kind'
import {
    countFailedEvaluation,
    type Evaluated,
    ended,
    evaluate,
    evaluatedValues,
    isEvent,
    ownersOf,
    type Subject,
    storedRow,
} from '@tinycld/core/server/internal/automation/evaluate-rule'
import { storeAnswer, storedAnswer } from '@tinycld/core/server/internal/automation/job-answers'
import { enqueueNotices } from '@tinycld/core/server/internal/automation/notices'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'
import { headOf } from '@tinycld/core/server/internal/automation/rule-reads'
import {
    packageOfRule,
    packageOfTrigger,
    RULE_OFF,
    type Rule,
    type Run,
    STEP_JOB,
    type StepPayload,
    TOO_SLOW,
} from '@tinycld/core/server/internal/automation/runs'
import { mayRead, TOO_LARGE } from '@tinycld/core/server/internal/automation/too-large'

// One text for each cause: another one would tell the owner of a personal rule that a record of another person exists
const NOT_FOR_RECORD = 'The record is gone, or this rule does not run for it.'
const NEEDS_RECORD = 'This rule does not run by hand or on a schedule any more.'
const NO_TRIGGER = 'The trigger of this rule is not available.'
const NOT_STARTED = 'The run could not start.'

export const START_JOB = 'automation-start'
export const START_ATTEMPTS = 5
/** With its answer, the functions of the package that say if the record is an event did their work. */
const EVENT_KEY = 'the-event-is-known'
/** With its answer, only a slow server ended the last try, and not the evaluation of the rule. */
const SLOW_KEY = 'the-server-was-slow'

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
        trigger_pkg: await packageOfRule(tx, ruleId),
        fired_at: Date.now(),
        results: [],
        collection: record?.collection ?? null,
        record_id: record?.id ?? null,
    })
    const payload: StartPayload = { runId: id, depth, evenIfOff }
    await jobs.enqueue(START_JOB, payload)
    return id
}

/** `checkOffRule` refuses with `reject`. It is given, because it needs `ferrobase:server` and this file does not. */
interface StartServer extends EngineServer {
    checkOffRule(rule: Rule, db: Tx): Promise<void>
}

/** Why a rule that is off may not run, as a text for its owner. */
async function refusalOf(rule: Rule, db: Db, { checkOffRule }: StartServer) {
    try {
        await checkOffRule(rule, db)
        return null
    } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'rejected') {
            return error.message
        }
        throw error
    }
}

interface Requested extends Evaluated {
    /** The rule does not run for this request at all: then `onRun` hears nothing, as for an event of no rule. */
    isRefused?: true
}

const refusedRun = (error: string): Requested => ({ ...ended({ error }), isRefused: true })

/** Why the owner of a personal rule gets no run for the record, or null. */
async function refusalOfOwner(
    rule: Rule,
    { entry }: Subject['trigger'],
    { collection, id }: { collection: string; id: string },
    db: Db
): Promise<Requested | null> {
    if (rule.scope !== 'personal') return null
    const actor = await ruleActor(db, rule, rule.trigger_ref)
    if ('refused' in actor) return ended({ error: actor.refused })
    const seen = await entry.parts.server.db.as(actor).get(collection as Address, id)
    return seen === null ? refusedRun(NOT_FOR_RECORD) : null
}

async function evaluateRequest(
    { collection, record_id }: Run,
    rule: Rule,
    { depth, evenIfOff }: StartPayload,
    attempt: number,
    db: Db,
    server: StartServer
): Promise<Requested> {
    if (!rule.enabled) {
        if (!evenIfOff) return ended({ error: RULE_OFF })
        // The call checked it too, but a user can change a rule that is off after the call, and no save checks it then
        const refused = await refusalOf(rule, db, server)
        if (refused !== null) return ended({ error: refused })
    }
    const trigger = findTrigger(rule.trigger_ref)
    if (trigger === undefined) return ended({ error: NO_TRIGGER })
    const subject = { trigger, isDeleted: false, changed: [], depth, evenIfOff }
    // In both cases, the rule can have another trigger since the call
    if (!collection || !record_id) {
        if (!('synthetic' in trigger.trigger)) return refusedRun(NEEDS_RECORD)
        const withNone = { ...subject, record: null, owners: new Set<string>() }
        return (await evaluate(rule, withNone, db, server)) ?? refusedRun(NOT_FOR_RECORD)
    }
    if (!('collection' in trigger.trigger) || trigger.trigger.collection !== collection) {
        return refusedRun(NOT_FOR_RECORD)
    }
    // Before the functions of the package: an error in one would tell the owner that the record exists
    const refused = await refusalOfOwner(rule, trigger, { collection, id: record_id }, db)
    if (refused !== null) return refused
    const { db: ofPackage } = trigger.entry.parts.server
    const record = await storedRow(trigger.entry, collection, record_id)
    if (record === null || !(await isEvent(trigger, record, ofPackage))) {
        return refusedRun(NOT_FOR_RECORD)
    }
    const owners = await ownersOf(trigger, record, ofPackage)
    if (attempt > 1) await storeAnswer(db, EVENT_KEY, true)
    const run = await evaluate(rule, { ...subject, record, owners }, db, server)
    return run ?? refusedRun(NOT_FOR_RECORD)
}

/**
 * The end of a run that no attempt could start. When the evaluation of the rule failed, it counts as a failure of the
 * rule, or a rule with a schedule would try for ever. An error of the functions of the package about the record is no
 * fault of the rule, and a read or a write that takes too long is none too.
 */
async function notStarted({ record_id }: Run, db: Db): Promise<Requested> {
    if ((await storedAnswer(db, SLOW_KEY)) !== null) return ended({ error: TOO_SLOW })
    const isOfRule = !record_id || (await storedAnswer(db, EVENT_KEY)) !== null
    return ended({ error: NOT_STARTED, ...(isOfRule && { isFailure: true }) })
}

/** The read of the rule would end each attempt with no memory, and then the run has no end. */
async function endTooLarge(runId: string, db: Db) {
    const write = async (tx: Tx) => {
        const now = await tx.get('core/rule_runs', runId)
        if (!now || now.finished_at !== null || now.run_plan !== null) return
        const values = evaluatedValues(ended({ error: TOO_LARGE.staysOn }))
        await tx.update('core/rule_runs', runId, values)
    }
    await db.transaction(write, { key: `too-large-run-${runId}` })
}

/**
 * The job of `requestRun`. It is safe to run again. `attempt` is 1 for the first time that it runs.
 *
 * An error starts the job again. The last attempt only ends the run, which else has no end. It calls no function of a
 * package: one that does not end would also stop this attempt.
 */
export async function startRequested(
    payload: StartPayload,
    attempt: number,
    db: Db,
    server: StartServer
) {
    const { runId } = payload
    const run = await db.get('core/rule_runs', runId)
    const head = run && (await headOf(db, run.rule))
    if (!run || !head) return
    if (!(await mayRead(db, head, server))) return endTooLarge(runId, db)
    const rule = await db.get('core/rules', head.id)
    if (!rule) return
    const isLast = attempt >= START_ATTEMPTS
    // Before the write: when it fails too, this line is all that says it, until `endLostRuns` ends the run
    if (isLast && run.finished_at === null && run.run_plan === null) {
        server.log.error('automation.start', 'a run could not start', { ruleId: rule.id, runId })
    }
    const noteSlow = async () => {
        if (attempt === START_ATTEMPTS - 1) await storeAnswer(db, SLOW_KEY, true)
    }
    let evaluated: Requested
    try {
        evaluated = isLast
            ? await notStarted(run, db)
            : await evaluateRequest(run, rule, payload, attempt, db, server)
    } catch (error) {
        if (isPassing(error)) await noteSlow()
        throw error
    }
    // What can fail now is only the write
    await noteSlow()
    const trigger = findTrigger(rule.trigger_ref)
    /** For a run that ends here. The last attempt calls no function of a package. */
    const tell = async () => {
        if (isLast || evaluated.isRefused || trigger === undefined) return
        const { collection, record_id: id } = run
        const record = collection && id ? { collection, id, atEvent: null, gone: null } : null
        const { matched, error } = evaluated
        const notice = { rule, runId, matched, failed: error !== null, limitReached: false }
        await enqueueNotices(trigger, record, [notice], server.jobs)
    }
    await db.transaction(
        async tx => {
            // The rule can go away with its runs at each moment
            const now = await tx.get('core/rule_runs', runId)
            if (!now || now.finished_at !== null || now.run_plan !== null) return
            // The rule can have another trigger since the call, and the values are of this one
            const trigger_pkg = packageOfTrigger(rule.trigger_ref)
            const values = { ...evaluatedValues(evaluated), trigger_pkg }
            await tx.update('core/rule_runs', runId, values)
            await countFailedEvaluation(tx, rule.id, evaluated, server)
            const step: StepPayload = { runIds: [runId], action: 0 }
            if (evaluated.plan !== null) await server.jobs.enqueue(STEP_JOB, step)
            else await tell()
        },
        { key: `start-run-${runId}` }
    )
}
