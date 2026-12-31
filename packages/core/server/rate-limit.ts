// The request limits of public routes. The caller gives its own `db` and `kv`, because the keys of `kv` are of one
// package. This module is the one place of the limits of public routes. Do not add functions to it.

import type { Db, kv } from 'ferrobase:server'

export interface RateRule {
    /** Keeps the counts of one limit apart from the counts of another. It has no `:`. */
    name: string
    /** A whole number from 1 to 1,000,000. */
    limit: number
    /** A whole number, at most 30 days: the longest life of an entry of `kv`. */
    windowMs: number
    /**
     * What the request takes of the limit, a whole number from 0 to 1,000,000, such as its size in units of some KiB.
     * With none it takes 1.
     */
    cost?: number
}

const LONGEST_WINDOW_MS = 30 * 24 * 60 * 60 * 1000
/** The largest `max` and `cost` of `kv.limit`. */
const MOST_REQUESTS = 1_000_000

/** The most bytes of a key of `kv`. */
const KV_KEY_BYTES = 512

/**
 * True when the request of `key` fits in the present window of the rule, and then it counts. A refused request does
 * not count. It throws on a wrong rule: that is an error of the code of the caller. Call it outside `db.transaction`: a
 * transaction that fails takes the count back.
 */
export async function allowRequest(
    // Only `kv` counts. The callers give their `db` too, from the time when a cost needed a transaction
    server: { db: Db; kv: typeof kv },
    { name, limit, windowMs, cost }: RateRule,
    key: string
): Promise<boolean> {
    checkRule({ name, limit, windowMs, cost })
    const entry = await entryOf(name, key)
    return (await server.kv.limit({ key: entry, max: limit, windowMs, cost })).allowed
}

// A wrong number must not reach the count, and the caller gets the name of its rule with the error
function checkRule({ name, limit, windowMs, cost }: RateRule) {
    const wrong = (problem: string) => new Error(`rate limit "${name}": ${problem}`)
    // With `:`, a name and a key can give the entry of another name
    if (name.includes(':')) throw wrong('name must not contain ":"')
    if (!Number.isInteger(limit) || limit < 1 || limit > MOST_REQUESTS) {
        throw wrong('limit must be a whole number from 1 to 1,000,000')
    }
    if (cost !== undefined && (!Number.isInteger(cost) || cost < 0 || cost > MOST_REQUESTS)) {
        throw wrong('cost must be a whole number from 0 to 1,000,000')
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
async function entryOf(name: string, key: string) {
    const entry = utf8(`limit:${name}:${key}`)
    if (entry.size <= KV_KEY_BYTES) return entry.text()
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
