// Dates of seed data, as offsets from one anchor day (`seedAnchorOf` of ./seed-anchor). A row with a fixed date goes
// stale: an open invoice becomes overdue, and the list of this month becomes empty.
// This directory is outside `packages/` because a server file of a package cannot import a file of another package,
// not even of core. It must not import `ferrobase:server` or a file of a package.

interface SeedTime {
    /** Local time. Without it, midnight. */
    hour?: number
    minute?: number
}

export type SeedDate =
    /** `days` after the anchor. */
    | ({ days: number } & SeedTime)
    /** Day 1 to 28, or the last day, of the month that is `months` after the month of the anchor. */
    | ({ months: number; day: number | 'end' } & SeedTime)
    /** A day of the calendar, in the year that is `years` after the year of the anchor. */
    | ({ years: number; month: number; day: number } & SeedTime)

interface Day {
    year: number
    /** 1 to 12. */
    month: number
    day: number
}

const DAY_MS = 86_400_000

const pad = (value: number, length: number) => String(value).padStart(length, '0')
const textOf = ({ year, month, day }: Day) => `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`

// The arithmetic is in UTC, where each day has 24 hours. The time zone counts only for an instant.
function dayOf(utc: number): Day {
    const date = new Date(utc)
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

function parseDay(value: string): Day | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (match === null) return null
    const [year, month, day] = match.slice(1).map(Number)
    const parsed = dayOf(Date.UTC(year, month - 1, day))
    // `Date` makes 2 March from 30 February
    return textOf(parsed) === value ? parsed : null
}

function requireInteger(name: string, value: number, min: number, max: number) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`seed date: ${name} must be an integer from ${min} to ${max}, not ${value}`)
    }
}

function dayInMonth(anchor: Day, months: number, day: number | 'end'): Day {
    requireInteger('months', months, -1200, 1200)
    // Not each month has day 29 to 31. The last day in its place would change the order of rows.
    if (day !== 'end') requireInteger('day', day, 1, 28)
    const index = anchor.year * 12 + (anchor.month - 1) + months
    const year = Math.floor(index / 12)
    const month = index - year * 12 + 1
    // Day 0 of the next month is the last day of this one
    return day === 'end' ? dayOf(Date.UTC(year, month, 0)) : { year, month, day }
}

function dayInYear(anchor: Day, years: number, month: number, day: number): Day {
    requireInteger('years', years, -100, 100)
    requireInteger('month', month, 1, 12)
    requireInteger('day', day, 1, 31)
    if (month === 2 && day === 29) {
        throw new Error('seed date: only a leap year has 29 February, so use 28')
    }
    const found = parseDay(textOf({ year: anchor.year + years, month, day }))
    if (found === null) throw new Error(`seed date: day ${day} does not exist in month ${month}`)
    return found
}

// The type permits `{ days: 1, months: 1, day: 5 }`: a union of objects accepts the fields of each member
function requireOneForm(date: SeedDate) {
    const fields = Object.keys(date).filter(name => name !== 'hour' && name !== 'minute')
    const form = fields.sort().join(', ')
    if (!['days', 'day, months', 'day, month, years'].includes(form)) {
        throw new Error(
            `seed date: give days, or months and day, or years, month and day, not {${form}}`
        )
    }
}

function resolve(date: SeedDate, anchor: string): Day & Required<SeedTime> {
    requireOneForm(date)
    const from = parseDay(anchor)
    if (from === null) {
        throw new Error(`seed date: the anchor must be a real YYYY-MM-DD day, not "${anchor}"`)
    }
    const { hour = 0, minute = 0 } = date
    requireInteger('hour', hour, 0, 23)
    requireInteger('minute', minute, 0, 59)
    if ('days' in date) {
        requireInteger('days', date.days, -36_600, 36_600)
        const day = dayOf(Date.UTC(from.year, from.month - 1, from.day + date.days))
        return { ...day, hour, minute }
    }
    const day =
        'months' in date
            ? dayInMonth(from, date.months, date.day)
            : dayInYear(from, date.years, date.month, date.day)
    return { ...day, hour, minute }
}

/** The day as `YYYY-MM-DD`, for a `text` field that holds a day. */
export const seedDay = (date: SeedDate, anchor: string): string => textOf(resolve(date, anchor))

/**
 * The local time in milliseconds since 1970 UTC, for a `date` field.
 *
 * It does not use `new Date(year, month, …)`. In the engine of the server, that constructor is up to an hour wrong for
 * the hours near a change of the clocks, and midnight can then be on the day before. `getTimezoneOffset` is right there.
 */
export function seedInstant(date: SeedDate, anchor: string): number {
    const { year, month, day, hour, minute } = resolve(date, anchor)
    const wall = Date.UTC(year, month - 1, day, hour, minute)
    const offsetAt = (instant: number) => new Date(instant).getTimezoneOffset() * 60_000
    // `wall` is less than a day from the instant, so these are the offsets on the two sides of a change
    const before = offsetAt(wall - DAY_MS)
    const after = offsetAt(wall + DAY_MS)
    const first = wall + before
    const second = wall + after
    // As the constructor in a browser: of a time that exists two times, the first; for one that does not exist, the
    // time after the change
    return offsetAt(first) !== before && offsetAt(second) === after ? second : first
}

/** The local time as a `Date`, for a text such as "March 2027". */
export const seedDate = (date: SeedDate, anchor: string): Date =>
    new Date(seedInstant(date, anchor))

/** The local day of `now`. */
export const seedToday = (now: Date): string =>
    textOf({ year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() })

/** True for a real day, written as `YYYY-MM-DD`. */
export const isSeedAnchor = (value: unknown): value is string =>
    typeof value === 'string' && parseDay(value) !== null
