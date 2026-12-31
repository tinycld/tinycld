// The hours of a backup as the user chooses them, and as the cron text that the server reads in UTC.

export interface Schedule {
    /** `other` is a cron text that the inputs cannot show. */
    frequency: 'never' | 'day' | 'week' | 'other'
    /** `HH:MM`. */
    time: string
    /** The day of the week, 0 for Sunday. */
    day: string
}

export const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/

const DAILY_OR_WEEKLY = /^([0-5]?\d) ([01]?\d|2[0-3]) \* \* (\*|[0-7])$/

/** What the inputs show before the user chooses a time and a day. */
const UNSET = { time: '03:00', day: '0' }

const twoDigits = (value: string) => value.padStart(2, '0')

export function scheduleOf(cron: unknown): Schedule {
    if (typeof cron !== 'string' || cron === '') return { frequency: 'never', ...UNSET }
    const found = DAILY_OR_WEEKLY.exec(cron.trim())
    if (!found) return { frequency: 'other', ...UNSET }
    const [, minute = '', hour = '', day = ''] = found
    const time = `${twoDigits(hour)}:${twoDigits(minute)}`
    if (day === '*') return { frequency: 'day', time, day: UNSET.day }
    // 7 is Sunday too
    return { frequency: 'week', time, day: String(Number(day) % 7) }
}

/** Undefined for no hours. */
export function cronOf({ frequency, time, day }: Record<keyof Schedule, string>) {
    if (frequency !== 'day' && frequency !== 'week') return undefined
    const found = TIME.exec(time.trim())
    if (!found) return undefined
    return `${Number(found[2])} ${Number(found[1])} * * ${frequency === 'week' ? day : '*'}`
}
