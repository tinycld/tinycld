// What leaves the server cannot come back: a message goes out one time at most, and a rule and a person have a limit for
// each hour.

import { LimitReached } from '@tinycld/core/server/internal/automation/action-params'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { runActor } from '@tinycld/core/server/internal/automation/owner'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'

type Kv = EngineServer['kv']

const HOUR_MS = 60 * 60 * 1000
// The longest that `kv` keeps a value. A claim must be there at the next attempt of the job, also when the server was
// off for days between the two. The result of the step deletes it.
export const CLAIM_TTL_MS = 30 * 24 * HOUR_MS

export interface Limit {
    count: number
    /** What a person reads at the limit: in the history for a step, or at a save. */
    reached: string
}

/** The sends in one hour, 4,000 at most: `kv` keeps the time of each one in one value, which has at most 64 KiB. */
export interface Budget {
    name: 'email' | 'webhook'
    ofRule: Limit
    /** For all the personal rules of one person together: a person can have many rules, and make more. */
    ofPerson: Limit
}

interface Hour extends Limit {
    key: string
}

/** The hours in which a send of the step takes a place. */
export function hoursOf(
    { rule, owner }: Pick<PlannedStep, 'rule' | 'owner'>,
    { name, ofRule, ofPerson }: Budget
): Hour[] {
    const hours = [{ ...ofRule, key: `budget:${name}:rule:${rule.id}` }]
    // The key has no id of a rule, so a rule that is deleted and made again does not start a new hour
    if (rule.scope === 'personal') {
        hours.push({ ...ofPerson, key: `budget:${name}:person:${owner.id}` })
    }
    return hours
}

const timesOf = async (kv: Kv, key: string) => (await kv.get<number[]>(key)) ?? []

/**
 * Takes a place in each hour, or in none. Gives the text of the limit that is reached, or null. Call it in a
 * transaction: `kv` is a part of it.
 */
export async function takePlaces(
    kv: Kv,
    hours: readonly Hour[],
    now: number
): Promise<string | null> {
    const taken = new Map<string, number[]>()
    for (const { key, count, reached } of hours) {
        const times = (await timesOf(kv, key)).filter(time => time > now - HOUR_MS)
        if (times.length >= count) return reached
        taken.set(key, [...times, now])
    }
    for (const [key, times] of taken) await kv.set(key, times, { ttl: HOUR_MS })
    return null
}

/** Gives back the places of `time`, for a send that did not start. */
export async function giveBack(kv: Kv, hours: readonly Hour[], time: number): Promise<void> {
    for (const { key } of hours) {
        const times = await timesOf(kv, key)
        const index = times.indexOf(time)
        if (index >= 0) await kv.set(key, times.toSpliced(index, 1), { ttl: HOUR_MS })
    }
}

type StepId = Pick<PlannedStep, 'runId' | 'index'>
const claimKey = ({ runId, index }: StepId) => `sent:${runId}:${index}`

/** Deletes the claim of a step, in the transaction that writes its result. */
export const dropClaim = (kv: Kv, step: StepId) => kv.delete(claimKey(step))

/**
 * The server takes no more sends now, so the message certainly did not leave it. The step is skipped, and it takes no
 * place in an hour.
 */
export class RateLimited extends Error {}

type Outcome = { is: 'free' | 'ended' | 'claimed' } | { is: 'over'; reached: string }

/**
 * Sends one time at most. The claim and the places in the hours are one transaction before the send. So an attempt that
 * finds the claim, and no result, does not know if the message left, and it does not send again. A send for an owner who
 * may not run the rule any more does not start, and takes no place.
 */
export async function sendOnce(
    step: PlannedStep,
    budget: Budget,
    signal: AbortSignal,
    send: () => Promise<void>
): Promise<void> {
    const { db, server } = step
    const { kv } = server
    const hours = hoursOf(step, budget)
    const now = Date.now()
    const outcome = await db.transaction(
        async (tx): Promise<Outcome> => {
            if (!(await step.isOpen(tx))) return { is: 'ended' }
            if ((await kv.get(claimKey(step))) !== null) return { is: 'claimed' }
            // What comes before a send can take some seconds
            const actor = await runActor(tx, step.rule, step.owner.id, step.trigger.ref)
            if ('refused' in actor) throw new Error(actor.refused)
            const reached = await takePlaces(kv, hours, now)
            if (reached !== null) return { is: 'over', reached }
            await kv.set(claimKey(step), true, { ttl: CLAIM_TTL_MS })
            return { is: 'free' }
        },
        // Without a new key, the next attempt of the job gets the stored answer of this one, and sends again
        { key: `claim-${crypto.randomUUID()}` }
    )
    if (outcome.is === 'ended') return
    if (outcome.is === 'claimed') {
        throw new Error('The server stopped during this action. It was not repeated.')
    }
    if (outcome.is === 'over') throw new LimitReached(outcome.reached)
    // The time limit can end the action during the transaction, and the run then has its result
    signal.throwIfAborted()
    try {
        await send()
    } catch (error) {
        if (!(error instanceof RateLimited)) throw error
        await db.transaction(() => giveBack(kv, hours, now), {
            key: `back-${crypto.randomUUID()}`,
        })
        throw new LimitReached(error.message)
    }
}
