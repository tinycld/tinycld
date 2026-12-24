/** Time for the answer, and for a clock of the device that is a little late. */
const BEFORE_END_MS = 60_000

/** A clock that is wrong by hours makes each time look late. The limit of the server is 60 requests a minute. */
const SHORTEST_PAUSE_MS = 30_000

/** A timer with a longer time ends at once. */
const LONGEST_TIMER_MS = 2 ** 31 - 1

interface ReadTimes {
    now: number
    /** The time of the last answer or failure. */
    lastRead: number
    /** The end of the link. */
    expiresAt?: number | null
    /** The end of the address of the file. */
    fileUrlEndsAt?: number
}

/**
 * The time until the page of a share reads its link again: at the end of the link, and a minute before the end of the
 * address. False when neither has an end.
 */
export function nextReadIn({
    now,
    lastRead,
    expiresAt = null,
    fileUrlEndsAt,
}: ReadTimes): number | false {
    const times: number[] = []
    if (expiresAt !== null) times.push(expiresAt)
    if (fileUrlEndsAt !== undefined) times.push(fileUrlEndsAt - BEFORE_END_MS)
    if (times.length === 0) return false
    const next = Math.max(Math.min(...times), lastRead + SHORTEST_PAUSE_MS)
    return Math.min(Math.max(next - now, 1), LONGEST_TIMER_MS)
}
