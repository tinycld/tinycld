// The rules about a decision on the terms of a package. The server and the client both use them, so the two never differ
// about which packages are open.

export type TermsState = 'none' | 'accepted' | 'pending'

/** What the rules need of a row of `core/terms_decisions`. */
export interface TermsDecision {
    readonly id: string
    readonly terms_version: string
    /** The server gives it. Null in a row that the server did not take yet. */
    readonly decided_at: number | null
}

const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/

export const isTermsVersion = (value: unknown): value is string =>
    typeof value === 'string' && VERSION.test(value)

/** `accepted` is the version of the newest acceptance. An older one does not count: a version that comes back asks again. */
export function termsStateOf(version: string | undefined, accepted: string | null): TermsState {
    if (version === undefined) return 'none'
    return version === accepted ? 'accepted' : 'pending'
}

function isAfter(row: TermsDecision, other: TermsDecision): boolean {
    const [time, otherTime] = [row.decided_at ?? 0, other.decided_at ?? 0]
    // `timeAfter` prevents equal times. The id gives both sides one answer for rows that did not come through the hook.
    return time === otherTime ? row.id > other.id : time > otherTime
}

/** The last decision that the server took, of the rows of one package. */
export function newestDecision<T extends TermsDecision>(rows: readonly T[]): T | null {
    let newest: T | null = null
    for (const row of rows) {
        if (row.decided_at === null) continue
        if (newest === null || isAfter(row, newest)) newest = row
    }
    return newest
}

/**
 * The time for a new decision of a package whose newest one is `newest`. It is always later, so the times have the order
 * of the server, also for two decisions in one millisecond and after a clock that went back.
 */
export const timeAfter = (newest: TermsDecision | null, now: number): number =>
    Math.max(now, (newest?.decided_at ?? Number.NEGATIVE_INFINITY) + 1)

/** If the owner declined `version`, and nobody accepted terms of the package after that. The rows are of one package. */
export function isDeclined(
    version: string,
    declined: readonly TermsDecision[],
    accepted: TermsDecision | null
): boolean {
    const newest = newestDecision(declined.filter(row => row.terms_version === version))
    if (newest === null) return false
    return accepted === null || isAfter(newest, accepted)
}
