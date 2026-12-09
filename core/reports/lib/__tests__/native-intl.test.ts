import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// Hermes on iOS has no Intl.NumberFormat.prototype.formatToParts, and neither
// platform has Intl.DateTimeFormat.prototype.formatToParts (Sentry TINYCLD-4Z).
// Each helper runs once with the full Intl of Node and once without those two
// methods, and must give the same text both times.

const NBSP = ' '

const MONEY: [number, string, string][] = [
    [0, 'USD', '$0.00'],
    [-0.4, 'USD', '$0.00'],
    [0.4, 'USD', '$0.00'],
    [-5, 'USD', '-$0.05'],
    [123456, 'USD', '$1,234.56'],
    [-123456, 'USD', '-$1,234.56'],
    [9007199254740991, 'USD', '$90,071,992,547,409.91'],
    [-9007199254740991, 'USD', '-$90,071,992,547,409.91'],
    [2 ** 53 + 2, 'USD', '$90,071,992,547,409.94'],
    [123456, 'EUR', '€1,234.56'],
    [-123456, 'EUR', '-€1,234.56'],
    [123456, 'CHF', `CHF${NBSP}1,234.56`],
    [-123456, 'CHF', `-CHF${NBSP}1,234.56`],
    [123456, 'JPY', '¥1,234.56'],
    [-123456, 'CAD', '-CA$1,234.56'],
    [123456, '', '1,234.56'],
    [-123456, '', '-1,234.56'],
    [123456, 'NOT A CODE', '1,234.56 NOT A CODE'],
]

const CHICAGO = 'America/Chicago'
const DATE_TIMES: [string, string, boolean, string][] = [
    ['2026-11-14 22:07:00.000Z', CHICAGO, true, 'Nov 14, 2026, 4:07 PM'],
    ['2026-11-14 22:07:00.000Z', CHICAGO, false, 'Nov 14, 2026, 16:07'],
    ['2026-11-15 06:00:00.000Z', CHICAGO, true, 'Nov 15, 2026, 12:00 AM'],
    ['2026-11-15 06:00:00.000Z', CHICAGO, false, 'Nov 15, 2026, 00:00'],
    ['2026-11-01 06:30:00.000Z', CHICAGO, true, 'Nov 1, 2026, 1:30 AM'],
    ['2026-11-01 07:30:00.000Z', CHICAGO, true, 'Nov 1, 2026, 1:30 AM'],
    ['2026-11-01 04:59:59.000Z', CHICAGO, true, 'Oct 31, 2026, 11:59 PM'],
    ['2026-11-14 22:07:00.000Z', 'Asia/Kolkata', false, 'Nov 15, 2026, 03:37'],
    ['2026-11-14 22:07:00.000Z', 'Not/AZone', true, 'Nov 14, 2026, 10:07 PM'],
    ['2026-11-14 22:07:00.000Z', 'UTC', false, 'Nov 14, 2026, 22:07'],
]

const ZONE_WORDS: [string, string][] = [
    [CHICAGO, 'Central Time'],
    ['Asia/Kolkata', 'India Standard Time'],
    ['Europe/Paris', 'Central European Time'],
    ['Not/AZone', 'UTC'],
]

const DAYS: [string, string, string][] = [
    ['2026-11-14 03:00:00.000Z', CHICAGO, '2026-11-13'],
    ['2026-11-14 03:00:00.000Z', 'UTC', '2026-11-14'],
    ['2026-01-05 20:00:00.000Z', 'Asia/Tokyo', '2026-01-06'],
]

const numberParts = Intl.NumberFormat.prototype.formatToParts
const dateParts = Intl.DateTimeFormat.prototype.formatToParts

function removeFormatToParts() {
    Reflect.deleteProperty(Intl.NumberFormat.prototype, 'formatToParts')
    Reflect.deleteProperty(Intl.DateTimeFormat.prototype, 'formatToParts')
}

function restoreFormatToParts() {
    Intl.NumberFormat.prototype.formatToParts = numberParts
    Intl.DateTimeFormat.prototype.formatToParts = dateParts
}

// Fresh modules each time: date-time.ts caches zone words, so a run must not
// see what the other run cached.
async function freshModules() {
    vi.resetModules()
    const money = await import('../money')
    const dateTime = await import('../date-time')
    return { money, dateTime }
}

describe.each([
    { engine: 'with formatToParts', setUp: () => {}, tearDown: () => {} },
    { engine: 'without formatToParts', setUp: removeFormatToParts, tearDown: restoreFormatToParts },
])('$engine', ({ setUp, tearDown }) => {
    let modules: Awaited<ReturnType<typeof freshModules>>

    beforeAll(async () => {
        setUp()
        modules = await freshModules()
    })

    afterAll(tearDown)

    it.each(MONEY)('formatMoney(%s, %j) is %j', (cents, currency, text) => {
        expect(modules.money.formatMoney(cents, currency)).toBe(text)
    })

    it.each(DATE_TIMES)('formatDateTime(%j, %j, %j) is %j', (value, zone, hour12, text) => {
        expect(modules.dateTime.formatDateTime(value, zone, hour12)).toBe(text)
    })

    it.each(ZONE_WORDS)('timeZoneWords(%j) is %j', (zone, words) => {
        expect(modules.dateTime.timeZoneWords(zone)).toBe(words)
    })

    it.each(DAYS)('dayInZone(%j, %j) is %j', (instant, zone, day) => {
        expect(modules.dateTime.dayInZone(new Date(instant.replace(' ', 'T')), zone)).toBe(day)
    })
})
