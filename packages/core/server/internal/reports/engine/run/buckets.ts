import type { Bucket } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import type { KeyValue } from '@tinycld/core/server/internal/reports/engine/run/paging'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'

// The periods of days, with the keys that `bucketed` gives them in SQL.

export interface Days {
    readonly from: string
    readonly to: string
}

const DAY_MS = 24 * 60 * 60_000

const padded = (n: number) => String(n).padStart(4, '0')

/** Two periods next to each other have numbers next to each other. */
function numberOf(bucket: Bucket, day: string, fiscalStart: number): number {
    const [year = 0, month = 0] = day.split('-').map(Number)
    switch (bucket) {
        case 'day':
            return Date.parse(`${day}T00:00:00Z`) / DAY_MS
        case 'month':
            return year * 12 + month - 1
        case 'quarter':
            return year * 4 + Math.floor((month - 1) / 3)
        case 'year':
            return year
        case 'fiscalYear':
            return fiscalStart > 1 && month >= fiscalStart ? year + 1 : year
    }
}

function keyOf(bucket: Bucket, n: number): KeyValue {
    switch (bucket) {
        case 'day':
            return new Date(n * DAY_MS).toISOString().slice(0, 10)
        case 'month':
            return `${padded(Math.floor(n / 12))}-${String((n % 12) + 1).padStart(2, '0')}`
        case 'quarter':
            return `${padded(Math.floor(n / 4))}-Q${(n % 4) + 1}`
        case 'year':
            return padded(n)
        case 'fiscalYear':
            return n
    }
}

/** The keys of the periods that these days touch: `most` of them, and how many there are. */
export function bucketsOf(bucket: Bucket, { from, to }: Days, fiscalStart: number, most: number) {
    if (!isIsoDay(from) || !isIsoDay(to) || to < from) return { keys: [], count: 0 }
    const first = numberOf(bucket, from, fiscalStart)
    const count = numberOf(bucket, to, fiscalStart) - first + 1
    const keys = Array.from({ length: Math.min(count, most) }, (_, i) => keyOf(bucket, first + i))
    return { keys, count }
}

/** `months` months from the first day of a month. */
function monthsFrom(year: number, month: number, months: number): Days {
    const dayAt = (monthIndex: number, day: number) => {
        const date = new Date(0)
        date.setUTCFullYear(year, monthIndex, day)
        return date.toISOString().slice(0, 10)
    }
    return { from: dayAt(month - 1, 1), to: dayAt(month - 1 + months, 0) }
}

const KEYS = {
    day: /^\d{4}-\d{2}-\d{2}$/,
    month: /^(\d{4})-(0[1-9]|1[0-2])$/,
    quarter: /^(\d{4})-Q([1-4])$/,
    year: /^(\d{4})$/,
}

/** The first and the last day of a period. The key of a blank date is no period. */
export function daysOfBucket(bucket: Bucket, key: KeyValue, fiscalStart: number): Days | undefined {
    if (bucket === 'fiscalYear') {
        if (typeof key !== 'number') return
        return monthsFrom(fiscalStart > 1 ? key - 1 : key, fiscalStart, 12)
    }
    const [text, year, part] = KEYS[bucket].exec(String(key)) ?? []
    if (!text) return
    switch (bucket) {
        case 'day':
            return { from: text, to: text }
        case 'month':
            return monthsFrom(Number(year), Number(part), 1)
        case 'quarter':
            return monthsFrom(Number(year), Number(part) * 3 - 2, 3)
        case 'year':
            return monthsFrom(Number(year), 1, 12)
    }
}
