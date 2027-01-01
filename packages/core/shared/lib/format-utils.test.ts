import {
    formatBytes,
    formatDate,
    formatFullDate,
    formatRelativeDate,
    formatTime,
    formatTimeAgo,
} from '@tinycld/core/shared/lib/format-utils'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

describe('formatDate', () => {
    it('formats a date field', () => {
        // Noon in UTC is the same day in most time zones
        expect(formatDate(Date.UTC(2026, 2, 14, 12))).toMatch(/Mar 14, 2026/)
    })

    it('returns empty string for an empty date field', () => {
        expect(formatDate(null)).toBe('')
        expect(formatTime(null)).toBe('')
        expect(formatRelativeDate(null)).toBe('')
        expect(formatTimeAgo(null)).toBe('')
    })
})

describe('formatFullDate', () => {
    it('gives the weekday and the full day', () => {
        // The language of the machine, so the parts are checked and not their order
        const text = formatFullDate(new Date(2027, 0, 1))
        for (const part of ['Friday', 'January', '2027']) expect(text).toContain(part)
    })
})

describe('formatTime', () => {
    it('gives the time with no day', () => {
        const text = formatTime(new Date(2020, 0, 2, 9, 5).getTime())
        expect(text).toMatch(/9:05/)
        expect(text).not.toMatch(/2020/)
    })
})

describe('formatRelativeDate', () => {
    it('gives the time of today, then the day', () => {
        vi.useFakeTimers({ now: new Date(2026, 8, 24, 12) })
        onTestFinished(() => void vi.useRealTimers())
        const at = (month: number, day: number, year = 2026) =>
            formatRelativeDate(new Date(year, month, day, 9, 5).getTime())
        expect(at(8, 24)).toMatch(/9:05/)
        expect(at(8, 23)).toBe('Yesterday')
        expect(at(8, 20)).toBe('Sep 20')
        expect(at(8, 20, 2025)).toBe('Sep 20, 2025')
    })
})

describe('formatTimeAgo', () => {
    const now = Date.UTC(2026, 8, 24, 12)
    const minutes = (count: number) => now - count * 60_000

    it('seconds, minutes, hours, days', () => {
        expect(formatTimeAgo(now - 20_000, now)).toBe('just now')
        expect(formatTimeAgo(minutes(5), now)).toBe('5m ago')
        expect(formatTimeAgo(minutes(3 * 60), now)).toBe('3h ago')
        expect(formatTimeAgo(minutes(2 * 24 * 60), now)).toBe('2d ago')
    })

    it('falls back to a date beyond a week', () => {
        const old = minutes(23 * 24 * 60)
        expect(formatTimeAgo(old, now)).toBe(new Date(old).toLocaleDateString())
    })
})

describe('formatBytes', () => {
    it('renders an em dash for zero', () => {
        expect(formatBytes(0)).toBe('—')
    })

    it('formats bytes/KB/MB/GB', () => {
        expect(formatBytes(512)).toBe('512 B')
        expect(formatBytes(1024)).toBe('1.0 KB')
        expect(formatBytes(1024 * 1024)).toBe('1.0 MB')
        expect(formatBytes(1024 * 1024 * 1024)).toBe('1.0 GB')
    })

    // A negative or non-finite size is never a real file size — it must not
    // render as "NaN undefined".
    it('renders a floor value for negative or non-finite input', () => {
        expect(formatBytes(-1)).toBe('0 B')
        expect(formatBytes(-1024)).toBe('0 B')
        expect(formatBytes(Number.NaN)).toBe('0 B')
        expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B')
    })

    // Fractional counts below one byte belong in the 'B' unit rather than
    // producing a negative log exponent.
    it('rounds sub-1 byte counts into the B unit', () => {
        expect(formatBytes(0.4)).toBe('0 B')
        expect(formatBytes(0.9)).toBe('1 B')
    })

    // TB is a real unit: without the extended units array + index clamp this
    // returned "1.0 undefined".
    it('formats terabytes and larger without falling off the unit array', () => {
        expect(formatBytes(1024 ** 4)).toBe('1.0 TB')
        expect(formatBytes(1024 ** 5)).toBe('1.0 PB')
    })

    // A value beyond the largest known unit clamps to PB rather than indexing
    // past the array end.
    it('clamps astronomically large sizes to the last unit', () => {
        expect(formatBytes(1024 ** 8)).toBe(`${(1024 ** 3).toFixed(1)} PB`)
    })
})
