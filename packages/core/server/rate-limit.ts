// The request limits of public routes. The caller gives its own `db` and `kv`, because the keys of `kv` are of one
// package. This module is the one place of the limits of public routes. Do not add functions to it.

import type { Db, kv } from 'ferrobase:server'

export interface RateRule {
    /** Keeps the counts of one limit apart from the counts of another. It has no `:`. */
    name: string
    /** With no `cost`, a whole number from 1 to 1,000,000. */
    limit: number
    /** A whole number, at most 30 days: the longest life of an entry of `kv`. */
    windowMs: number
    /**
     * What the request takes of the limit, such as its bytes. Give it in each request of a rule or in none: the requests
     * with a cost have a count of their own.
     */
    cost?: number
}

const LONGEST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
/** The largest `max` of `kv.limit`. */
const MOST_REQUESTS = 1_000_000

/** The most bytes of a key of `kv`. */
const KV_KEY_BYTES = 512
/** The most bytes of the number of a window, with the `:` before it. */
const WINDOW_BYTES = 17

/**
 * True when the request of `key` fits in the present window of the rule, and then it counts. A refused request does
 * not count. It throws on a wrong rule: that is an error of the code of the caller. Call it outside `db.transaction`: a
 * transaction that fails takes the count back.
 *
 * Do not use a rule with a `cost` in a job. Its transaction has no key of its own, so a second attempt of the job gets
 * the answer of the first one, and the request does not count (G130). With no `cost`, a rule is safe in a job.
 */
export async function allowRequest(
    server: { db: Db; kv: typeof kv },
    { name, limit, windowMs, cost }: RateRule,
    key: string
): Promise<boolean> {
    checkRule({ name, limit, windowMs, cost })
    const prefix = await entryPrefix(name, key)
    if (cost === undefined) {
        return (await server.kv.limit({ key: prefix, max: limit, windowMs })).allowed
    }
    // `kv.limit` counts each request as 1. In one transaction, so that requests at the same time cannot read the same
    // count
    return server.db.transaction(async () => {
        const now = Date.now()
        const window = Math.floor(now / windowMs)
        const entry = `${prefix}:${window}`
        const count = ((await server.kv.get<number>(entry)) ?? 0) + cost
        if (count > limit) return false
        await server.kv.set(entry, count, { ttl: (window + 1) * windowMs - now })
        return true
    })
}

// A wrong number must not reach the count: NaN passes each comparison, and a negative cost gives requests back
function checkRule({ name, limit, windowMs, cost }: RateRule) {
    const wrong = (problem: string) => new Error(`rate limit "${name}": ${problem}`)
    // With `:`, a name and a key can give the entry of another name
    if (name.includes(':')) throw wrong('name must not contain ":"')
    if (cost === undefined) {
        if (!Number.isInteger(limit) || limit < 1 || limit > MOST_REQUESTS) {
            throw wrong('limit must be a whole number from 1 to 1,000,000 with no cost')
        }
    } else {
        if (!Number.isFinite(cost) || cost < 0) {
            throw wrong('cost must be a finite number of 0 or more')
        }
        if (!Number.isFinite(limit)) throw wrong('limit must be a finite number')
    }
    if (!Number.isInteger(windowMs) || windowMs < 1 || windowMs > LONGEST_WINDOW_MS) {
        throw wrong('windowMs must be a whole number from 1 to 30 days')
    }
}

/**
 * The key of the caller can be text that a client sent, and `kv` throws on a key that is too long or is not UTF-8. A
 * `Blob` holds UTF-8, so its text is safe: half a surrogate pair becomes U+FFFD. A digest stands for a long key, in a
 * name space of its own, so that no short key can name the same entry.
 */
async function entryPrefix(name: string, key: string) {
    const prefix = utf8(`limit:${name}:${key}`)
    if (prefix.size <= KV_KEY_BYTES - WINDOW_BYTES) return prefix.text()
    const digest = await crypto.subtle.digest('SHA-256', await utf8(key).arrayBuffer())
    const hex = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0'))
    return `limit-hashed:${name}:${hex.join('')}`
}

// The engine of the server has no `TextEncoder`
const utf8 = (text: string) => new Blob([text])

export function tooManyRequests(windowMs: number): Response {
    return Response.json(
        { error: { code: 'too_many_requests', message: 'Too many requests. Try again later.' } },
        { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil(windowMs / 1000))) } }
    )
}
