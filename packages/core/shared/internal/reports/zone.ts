import { isIsoDay } from './dates'

/**
 * The time zone of the reader. The client gives the changes of its clock, because server code has no time zones. Each change
 * is an instant and the minutes that the clock is ahead of UTC from then on. The first one also holds for the time before it.
 */
export interface Zone {
    name: string
    changes: readonly (readonly [fromMs: number, offsetMinutes: number])[]
}

const MOST_CHANGES = 600
// No clock is more than 14 hours from UTC
const MOST_OFFSET = 14 * 60
const MINUTE = 60_000

/** What is wrong with a zone that a client sent, or null. */
export function zoneProblem({ changes }: Zone): string | null {
    if (changes.length > MOST_CHANGES)
        return `a time zone has at most ${MOST_CHANGES} changes of its clock`
    for (const [index, [from, offset]] of changes.entries()) {
        if (!Number.isSafeInteger(from) || !Number.isInteger(offset))
            return 'a change of the clock is two whole numbers'
        if (Math.abs(offset) > MOST_OFFSET)
            return `a clock is at most ${MOST_OFFSET} minutes from UTC`
        const before = changes[index - 1]
        if (before && before[0] >= from) return 'the changes of the clock are not in order'
    }
    return null
}

/** The first instant of a day that a clock shows, where `localMs` is the midnight of the day as if the clock were UTC. */
function startOf(localMs: number, { changes }: Zone): number {
    for (const [index, [from, offset]] of changes.entries()) {
        const midnight = localMs - offset * MINUTE
        // After the change the clock can be past this midnight already: the day then starts with the change
        const start = index === 0 ? midnight : Math.max(from, midnight)
        const next = changes[index + 1]
        if (!next || start < next[0]) return start
    }
    return localMs
}

/** The first instant of a day (`YYYY-MM-DD`), and that of the next day. With no zone, the days of UTC. */
export function dayBounds(
    day: string,
    zone: Zone = { name: 'UTC', changes: [] }
): [startMs: number, endMs: number] {
    if (!isIsoDay(day)) throw new RangeError(`${JSON.stringify(day)} is no day`)
    const midnight = Date.parse(`${day}T00:00:00Z`)
    return [startOf(midnight, zone), startOf(midnight + 24 * 60 * MINUTE, zone)]
}
