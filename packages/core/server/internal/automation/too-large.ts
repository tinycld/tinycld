// A rule that is too large for the engine goes off, and its owner sees why.
//
// The write of such a rule can fail for the same size: its hook has 100 ms, and the memory of a job is small. So each one
// has a job of its own, and the jobs that found it only go on without it.

import type { AggregateDb, Db } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { ended, evaluatedValues } from '@tinycld/core/server/internal/automation/evaluate-rule'
import { tellRuleStopped } from '@tinycld/core/server/internal/automation/failed-runs'
import { storedAnswer } from '@tinycld/core/server/internal/automation/job-answers'
import { RULE_COST } from '@tinycld/core/server/internal/automation/limits'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import {
    headOf,
    headOfRuleOn,
    nameOfRule,
    type RuleHead,
} from '@tinycld/core/server/internal/automation/rule-reads'
import { packageOfRule, type Rule } from '@tinycld/core/server/internal/automation/runs'

export const TOO_LARGE_JOB = 'automation-too-large'
export const TOO_LARGE_ATTEMPTS = 5
const DAY = 24 * 60 * 60 * 1000
const OFF_KEY = 'turn-off-the-large-rule'

export interface TooLargePayload {
    ruleId: string
}

export const TOO_LARGE = {
    isOff: 'This rule is too large to run, so it is off now. Make it smaller, then turn it on again.',
    staysOn: 'This rule is too large to run. Make it smaller or delete it.',
}

const markOf = (ruleId: string) => `automation.too-large:${ruleId}`

/** At most one time each day for a rule that stays too large. */
async function setAside(
    db: Db,
    { id }: Pick<Rule, 'id'>,
    { jobs, kv }: Pick<EngineServer, 'jobs' | 'kv'>
) {
    const payload: TooLargePayload = { ruleId: id }
    await db.transaction(
        async () => {
            if (!(await kv.set(markOf(id), true, { ifAbsent: true, ttl: DAY }))) return
            await jobs.enqueue(TOO_LARGE_JOB, payload)
        },
        { key: `too-large-rule-${id}` }
    )
}

/** `size` is a field of the rule, and the guard sets it at each save. A rule whose size is not known is not a small one. */
const isTooLarge = ({ size }: Pick<Rule, 'size'>) => size === null || size > RULE_COST

/**
 * Whether anybody can hear of the rule or correct it. Nobody does that for a personal rule of a deleted person, and
 * `ruleActor` runs no such rule. So its size starts no job, or a rule that cannot be turned off would start one each day.
 */
async function hasReader(db: AggregateDb, { scope, owner }: Pick<Rule, 'scope' | 'owner'>) {
    if (scope === 'org') return true
    // Not the full user: its other fields can be large
    const [user] = await db.aggregate('users', {
        where: { id: { _eq: owner }, deleted: { _eq: false } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    return Number(user?.values.count ?? 0) > 0
}

/**
 * Call it before each read of a full rule in a job that has rules of more than one person. With false, this job must go
 * on without the rule, and a job of its own turns it off (`turnOff`).
 */
export async function mayRead(
    db: Db,
    head: Pick<RuleHead, 'id' | 'scope' | 'owner' | 'size'>,
    server: Pick<EngineServer, 'jobs' | 'kv'>
): Promise<boolean> {
    if (!isTooLarge(head)) return true
    if (await hasReader(db, head)) await setAside(db, head, server)
    return false
}

/**
 * The job of `mayRead`. It is safe to run again. `attempt` is 1 for the first time that it runs. The last attempt does
 * not turn the rule off, because that is what ended the others. No job runs the rule all the same.
 */
export async function turnOff(
    { ruleId }: TooLargePayload,
    attempt: number,
    db: Db,
    server: EngineServer
) {
    const isLast = attempt >= TOO_LARGE_ATTEMPTS
    // An earlier attempt turned it off, and then its owner was not told
    const earlier = attempt > 1 ? await storedAnswer<string | null>(db, OFF_KEY) : null
    if (earlier !== null) {
        const { answer: runId } = earlier
        if (runId !== null) await tell(ruleId, 'tooLarge', runId, isLast, db, server)
        return
    }
    const { kv, log } = server
    const head = await headOfRuleOn(db, ruleId)
    if (head === null || !isTooLarge(head)) {
        // Its owner was faster. The next time, it needs a job again
        await kv.delete(markOf(ruleId))
        return
    }
    if (!(await hasReader(db, head))) return
    if (isLast) {
        log.error('automation.too_large', 'a rule that is too large cannot be turned off', {
            ruleId,
        })
    }
    const runId = await db.transaction(
        async tx => {
            // A person can delete it, turn it off or make it smaller at each moment
            const now = await headOfRuleOn(tx, ruleId)
            if (now === null || !isTooLarge(now)) {
                await kv.delete(markOf(ruleId))
                return null
            }
            // With its record back, the write alone would fill the memory of the job
            if (!isLast) {
                await tx.update('core/rules', ruleId, { enabled: false }, { record: false })
            }
            const run = await tx.create('core/rule_runs', {
                rule: ruleId,
                trigger_pkg: await packageOfRule(tx, ruleId),
                fired_at: Date.now(),
                results: [],
                // Not the record of the event: nothing says here if the owner may hear of it
                collection: null,
                record_id: null,
                ...evaluatedValues(ended({ error: isLast ? TOO_LARGE.staysOn : TOO_LARGE.isOff })),
            })
            if (!isLast) await kv.delete(markOf(ruleId))
            return run.id
        },
        { key: isLast ? 'say-that-the-large-rule-stays-on' : OFF_KEY }
    )
    if (runId === null) return
    await tell(ruleId, isLast ? 'tooLargeAndOn' : 'tooLarge', runId, isLast, db, server)
}

/** Not with the write that turns the rule off: a notice that fails must not turn the rule on again. */
async function tell(
    ruleId: string,
    cause: 'tooLarge' | 'tooLargeAndOn',
    runId: string,
    isLast: boolean,
    db: Db,
    server: EngineServer
) {
    try {
        const head = await headOf(db, ruleId)
        if (head === null) return
        const rule = { ...head, name: await nameOfRule(db, ruleId) }
        await db.transaction(tx => tellRuleStopped(tx, rule, { cause, time: runId }, server), {
            key: 'tell-of-the-large-rule',
        })
    } catch (error) {
        // The run in the history of the rule says it too
        if (isLast) {
            server.log.error('automation.too_large', 'nobody was told that a rule is too large', {
                ruleId,
                ...kindOfError(error),
            })
        }
        throw error
    }
}
