/** The times of a schedule, in UTC. Sunday is the weekday 0. */
export interface Cron {
    minutes: ReadonlySet<number>
    hours: ReadonlySet<number>
    days: ReadonlySet<number>
    months: ReadonlySet<number>
    weekdays: ReadonlySet<number>
}

const NAMES = new Map([
    ['@yearly', '0 0 1 1 *'],
    ['@annually', '0 0 1 1 *'],
    ['@monthly', '0 0 1 * *'],
    ['@weekly', '0 0 * * 0'],
    ['@daily', '0 0 * * *'],
    ['@midnight', '0 0 * * *'],
    ['@hourly', '0 * * * *'],
])

// The most days that each month can have
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

// The longest wait of a schedule: a 29th of February on one weekday, across the year 2100, which has none
const SEARCH_YEARS = 40

/**
 * Five fields (minute, hour, day of the month, month, day of the week) or a
 * name such as `@daily`. Null for a text that is not valid, or that names a day
 * which no month has.
 */
export function parseCron(text: string): Cron | null {
    const parts = (NAMES.get(text) ?? text).split(' ')
    if (parts.length !== 5) return null
    const [minute = '', hour = '', day = '', month = '', weekday = ''] = parts
    const minutes = parseField(minute, 0, 59)
    const hours = parseField(hour, 0, 23)
    const days = parseField(day, 1, 31)
    const months = parseField(month, 1, 12)
    const weekdays = parseField(weekday, 0, 6)
    if (!minutes || !hours || !days || !months || !weekdays) return null
    const firstDay = Math.min(...days)
    const runs = [...months].some(value => firstDay <= (DAYS_IN_MONTH[value - 1] ?? 0))
    return runs ? { minutes, hours, days, months, weekdays } : null
}

/** A list of `*`, `5`, `1-30`, and a step after `*` or a range. */
function parseField(field: string, min: number, max: number): Set<number> | null {
    const values = new Set<number>()
    for (const item of field.split(',')) {
        const [span = '', stepText, ...more] = item.split('/')
        const step = stepText === undefined ? 1 : parseNumber(stepText, 1, max)
        if (step === null || more.length > 0) return null
        const range = span === '*' ? [min, max] : parseRange(span, min, max, step)
        if (!range) return null
        const [from = min, to = max] = range
        for (let value = from; value <= to; value += step) values.add(value)
    }
    return values
}

function parseRange(span: string, min: number, max: number, step: number): number[] | null {
    const [first = '', last, ...more] = span.split('-')
    // `2/3` has no end, so it says nothing
    if (more.length > 0 || (last === undefined && step !== 1)) return null
    const from = parseNumber(first, min, max)
    if (from === null) return null
    const to = last === undefined ? from : parseNumber(last, from, max)
    return to === null ? null : [from, to]
}

function parseNumber(text: string, min: number, max: number): number | null {
    if (!/^\+?\d+$/.test(text)) return null
    const value = Number(text)
    return value >= min && value <= max ? value : null
}

/**
 * The first time of the schedule after `after`, in milliseconds. A time must
 * have the day of the month and also the day of the week, as in the scheduler
 * that the rules had before. Other crons take one of the two.
 *
 * No schedule that `parseCron` accepts waits longer than 40 years, so the error
 * at the end is only for a `Cron` that was made in another way.
 */
export function nextRun(cron: Cron, after: number): number {
    let time = (Math.floor(after / 60_000) + 1) * 60_000
    const from = new Date(after)
    const limit = Date.UTC(
        from.getUTCFullYear() + SEARCH_YEARS,
        from.getUTCMonth(),
        from.getUTCDate(),
        from.getUTCHours(),
        from.getUTCMinutes()
    )
    while (time <= limit) {
        const date = new Date(time)
        const year = date.getUTCFullYear()
        const month = date.getUTCMonth()
        const day = date.getUTCDate()
        const hour = date.getUTCHours()
        if (!cron.months.has(month + 1)) {
            time = Date.UTC(year, month + 1, 1)
        } else if (!cron.days.has(day) || !cron.weekdays.has(date.getUTCDay())) {
            time = Date.UTC(year, month, day + 1)
        } else if (!cron.hours.has(hour)) {
            time = Date.UTC(year, month, day, hour + 1)
        } else if (!cron.minutes.has(date.getUTCMinutes())) {
            time += 60_000
        } else {
            return time
        }
    }
    throw new Error(`the schedule has no time in ${SEARCH_YEARS} years`)
}
