// What leaves the server cannot come back: a message goes out one time at most, and a rule has a limit for each hour.

import { SkippedAction } from '@tinycld/core/server/internal/automation/action-params'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'

type Kv = EngineServer['kv']

const HOUR_MS = 60 * 60 * 1000
// The longest that `kv` keeps a value. A claim must be there at the next attempt of the job, also when the server was
// off for days between the two. The result of the step deletes it.
const CLAIM_TTL_MS = 30 * 24 * HOUR_MS

export interface Budget {
    name: 'email' | 'webhook'
    limit: number
    /** What the history shows for a step over the limit. */
    reached: string
}

const budgetKey = (name: Budget['name'], ruleId: string) => `budget:${name}:${ruleId}`

/** The times of the sends of the last hour. */
async function sendsOf(kv: Kv, name: Budget['name'], ruleId: string, now: number) {
    const times = (await kv.get<number[]>(budgetKey(name, ruleId))) ?? []
    return times.filter(time => time > now - HOUR_MS)
}

/** Takes a place in the last hour of the rule, when there is one. Call it in a transaction: `kv` is a part of it. */
export async function takeBudget(
    kv: Kv,
    name: Budget['name'],
    ruleId: string,
    limit: number,
    now: number
): Promise<boolean> {
    const times = await sendsOf(kv, name, ruleId, now)
    if (times.length >= limit) return false
    await kv.set(budgetKey(name, ruleId), [...times, now], { ttl: HOUR_MS })
    return true
}

/** Gives back the place of `time`, for a send that did not start. */
export async function giveBack(kv: Kv, name: Budget['name'], ruleId: string, time: number) {
    const times = (await kv.get<number[]>(budgetKey(name, ruleId))) ?? []
    const index = times.indexOf(time)
    if (index < 0) return
    await kv.set(budgetKey(name, ruleId), times.toSpliced(index, 1), { ttl: HOUR_MS })
}

type StepId = Pick<PlannedStep, 'runId' | 'index'>
const claimKey = ({ runId, index }: StepId) => `sent:${runId}:${index}`

/** Deletes the claim of a step, in the transaction that writes its result. */
export const dropClaim = (kv: Kv, step: StepId) => kv.delete(claimKey(step))

/** The message certainly did not leave the server. The step is skipped, and the rule keeps its place in the hour. */
export class NotSent extends Error {}

/**
 * Sends one time at most. The claim and the place in the hour are one transaction before the send. So an attempt that
 * finds the claim, and no result, does not know if the message left, and it does not send again.
 */
export async function sendOnce(
    step: PlannedStep,
    { name, limit, reached }: Budget,
    signal: AbortSignal,
    send: () => Promise<void>
): Promise<void> {
    const { db, rule, server } = step
    const { kv } = server
    const now = Date.now()
    const outcome = await db.transaction(
        async tx => {
            if (!(await step.isOpen(tx))) return 'ended'
            if ((await kv.get(claimKey(step))) !== null) return 'claimed'
            if (!(await takeBudget(kv, name, rule.id, limit, now))) return 'over'
            await kv.set(claimKey(step), true, { ttl: CLAIM_TTL_MS })
            return 'free'
        },
        // Without a new key, the next attempt of the job gets the stored answer of this one, and sends again
        { key: `claim-${crypto.randomUUID()}` }
    )
    if (outcome === 'ended') return
    if (outcome === 'claimed') {
        throw new Error('The server stopped during this action. It was not repeated.')
    }
    if (outcome === 'over') throw new SkippedAction(reached)
    // The time limit can end the action during the transaction, and the run then has its result
    signal.throwIfAborted()
    try {
        await send()
    } catch (error) {
        if (!(error instanceof NotSent)) throw error
        await db.transaction(() => giveBack(kv, name, rule.id, now), {
            key: `back-${crypto.randomUUID()}`,
        })
        throw new SkippedAction(error.message)
    }
}
