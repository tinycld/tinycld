// The limits of the public routes of share links: of requests, and of the downloads of one link.

import type { RateRule } from '@tinycld/core/server/rate-limit'

const MINUTE = 60 * 1000

/**
 * Rules for `allowRequest`. The key of `link` and `attachment` is the token of the link, from the checked link: a wrong
 * token must not get an entry in `kv`. Never use the token of a session as the key: a visitor can open many sessions, and
 * each one would have its own count. So all visitors of a link share these counts. A route knows the network of the client
 * (`ctx.client.network`), and lane 1f adds a limit for each one. The key of `code` is the email.
 */
export const SHARE_LIMITS = {
    link: { name: 'share-link', limit: 60, windowMs: MINUTE },
    code: { name: 'share-code', limit: 10, windowMs: MINUTE },
    attachment: { name: 'share-attachment', limit: 600, windowMs: MINUTE },
} satisfies Record<string, RateRule>

/** The counters of one link, which the package keeps in the row of the link. */
export interface DownloadCounters {
    /** All downloads of the link. */
    count: number
    /** The downloads of `day`. */
    dayCount: number
    /** `YYYY-MM-DD` in UTC. Empty before the first download. */
    day: string
}

/** 0 is no limit. */
export interface DownloadLimits {
    lifetime: number
    perDay: number
}

/**
 * The counters after one more download, or null when the link has none left. Read the counters and write the new ones in
 * one transaction, before the first byte goes out. It throws on a wrong number or day, which is an error of the caller.
 */
export function countDownload(
    counters: DownloadCounters,
    limits: DownloadLimits,
    now: number
): DownloadCounters | null {
    checkNumbers(counters, limits)
    const today = new Date(now).toISOString().slice(0, 10)
    // A stored day after today means that the clock went back. It goes on: a new count at each such step would give the
    // downloads of a day again. The two texts have the same form, so their order is that of the days.
    const isNewDay = counters.day < today
    const dayCount = isNewDay ? 0 : counters.dayCount
    if (isUsedUp(counters.count, limits.lifetime) || isUsedUp(dayCount, limits.perDay)) return null
    return {
        count: counters.count + 1,
        dayCount: dayCount + 1,
        day: isNewDay ? today : counters.day,
    }
}

const isUsedUp = (count: number, limit: number) => limit > 0 && count >= limit

// NaN passes each comparison, so a wrong number would open the limit without a word
function checkNumbers({ count, dayCount, day }: DownloadCounters, limits: DownloadLimits): void {
    const { lifetime, perDay } = limits
    for (const [name, value] of Object.entries({ count, dayCount, lifetime, perDay })) {
        if (!Number.isInteger(value) || value < 0) {
            throw new Error(`share downloads: ${name} must be a whole number of 0 or more`)
        }
    }
    if (day !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        throw new Error('share downloads: day must be YYYY-MM-DD, or empty')
    }
}

/**
 * True when the request counts as a download: each GET, also one with a `Range`, because `sharedFileResponse` answers it
 * with the full file. HEAD gives no bytes.
 *
 * With G63 a range gives a part of the file, and a seek in a video must then not count again. A part must still be no way
 * around the limit: `bytes=1-` is almost the full file.
 */
export const startsDownload = (request: Request): boolean => request.method === 'GET'

/** The answer when `countDownload` gives null. It does not say which limit was passed. */
export function downloadLimitReached(): Response {
    const message = 'This link has reached its download limit.'
    return Response.json({ error: { code: 'download_limit', message } }, { status: 429 })
}
