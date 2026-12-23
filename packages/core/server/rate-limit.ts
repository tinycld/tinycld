// The request limits of public routes. The caller gives its own `db` and `kv`, because the keys of `kv` are of one
// package.

import type { Db, kv } from 'ferrobase:server'

export interface RateRule {
    /** Keeps the counts of one limit apart from the counts of another. */
    name: string
    limit: number
    /** At most 30 days, the longest life of an entry of `kv`. */
    windowMs: number
    cost?: number
}

/** The most bytes of a key of `kv`. */
const KV_KEY_BYTES = 512
/** The most bytes of the number of a window, with the `:` before it. */
const WINDOW_BYTES = 17

/**
 * True when the request of `key` fits in the present window of the rule, and then it counts. A refused request does
 * not count.
 */
export async function allowRequest(
    server: { db: Db; kv: typeof kv },
    { name, limit, windowMs, cost = 1 }: RateRule,
    key: string
): Promise<boolean> {
    const prefix = await entryPrefix(name, key)
    // In one transaction, so that requests at the same time cannot read the same count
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
