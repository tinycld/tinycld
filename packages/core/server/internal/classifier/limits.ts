// How much one person and one call can ask of the classifier. To change a limit, change its number here.

import type { kv } from 'ferrobase:server'

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

/**
 * The budget is of the organization, and one person must not use all of it. Each user that a request serves counts one.
 * The turns of a day are in one value of `kv`, which takes 64 KiB: 1,400 a day at most.
 */
export const OF_PERSON = { hour: 200, day: 1_000 }

/** The users of one call for one record. They are in one job, and in one filter, which takes 100 ids at most. */
export const MOST_USERS = 50

/**
 * After it, a new request takes the place of the request, and the daily job gives it an end. A job then works for it only
 * when the server was off for so long. That job saves nothing, so the user has one result.
 */
export const LONGEST_WAIT_MS = DAY_MS

type Kv = Pick<typeof kv, 'get' | 'set'>
/** The time of each turn, by the id of its request. */
type Turns = Record<string, number>

const keyOf = (user: string) => `classifier-person:${user}`

/**
 * Takes the place of one classification, or gives false at a limit. A request that has its turn takes no second one, also
 * in another job. Call it in a transaction: `kv` is a part of it.
 */
export async function takeTurn(
    kv: Kv,
    user: string,
    request: string,
    now: number
): Promise<boolean> {
    const all = Object.entries((await kv.get<Turns>(keyOf(user))) ?? {})
    const turns = all.filter(([, time]) => time > now - DAY_MS)
    if (turns.some(([id]) => id === request)) return true
    const ofHour = turns.filter(([, time]) => time > now - HOUR_MS)
    if (turns.length >= OF_PERSON.day || ofHour.length >= OF_PERSON.hour) return false
    turns.push([request, now])
    await kv.set(keyOf(user), Object.fromEntries(turns), { ttl: DAY_MS })
    return true
}

/** For a request that was not made. Call it in a transaction. */
export async function giveTurnBack(kv: Kv, user: string, request: string): Promise<void> {
    const { [request]: turn, ...others } = (await kv.get<Turns>(keyOf(user))) ?? {}
    if (turn !== undefined) await kv.set(keyOf(user), others, { ttl: DAY_MS })
}
