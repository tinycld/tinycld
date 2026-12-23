// How much one person and one call can ask of the classifier. To change a limit, change its number here.

import type { kv } from 'ferrobase:server'

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

/**
 * The budget is of the organization, and one person must not use all of it. Each user that a request serves counts one.
 * The time of each classification of a day is in one value of `kv`, which takes 64 KiB: 4,000 a day at most.
 */
export const OF_PERSON = { hour: 200, day: 1_000 }

/**
 * The users of one call for one record. One transaction saves all their results and enqueues a job for each, and it must
 * end in 1 s, also on a busy computer: 100 jobs took 72 ms at a load of 48 on 14 cores. A filter takes 100 ids at most.
 */
export const MOST_USERS = 50

type Kv = Pick<typeof kv, 'get' | 'set'>

/** Takes the place of one classification, or gives false at a limit. Call it in a transaction: `kv` is a part of it. */
export async function takeTurn(kv: Kv, user: string, now: number): Promise<boolean> {
    const key = `classifier-person:${user}`
    const times = ((await kv.get<number[]>(key)) ?? []).filter(time => time > now - DAY_MS)
    const ofHour = times.filter(time => time > now - HOUR_MS)
    if (times.length >= OF_PERSON.day || ofHour.length >= OF_PERSON.hour) return false
    await kv.set(key, [...times, now], { ttl: DAY_MS })
    return true
}
