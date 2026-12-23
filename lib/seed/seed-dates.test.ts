import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
    isSeedAnchor,
    type SeedDate,
    seedDate,
    seedDay,
    seedInstant,
    seedToday,
} from './seed-dates'

// The anchors here are fixed: these tests pin calendar arithmetic, which must give the same result on each day.

const pad = (value: number) => String(value).padStart(2, '0')

/** Each 1st, 15th and last day of the months of 2027 and 2028, and 29 February 2028. */
function sweepAnchors(): string[] {
    const anchors = ['2028-02-29']
    for (const year of [2027, 2028]) {
        for (let month = 1; month <= 12; month++) {
            const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
            for (const day of [1, 15, last]) anchors.push(`${year}-${pad(month)}-${pad(day)}`)
        }
    }
    return anchors
}

const ZONES = [
    // January and July, in minutes. A zone that does not apply would let each test below pass in UTC.
    { zone: 'Pacific/Auckland', offsets: [-780, -720] },
    { zone: 'America/Los_Angeles', offsets: [480, 420] },
    { zone: 'UTC', offsets: [0, 0] },
]

describe.each(ZONES)('in the time zone $zone', ({ zone, offsets }) => {
    const before = process.env.TZ

    beforeAll(() => {
        process.env.TZ = zone
    })

    afterAll(() => {
        if (before === undefined) delete process.env.TZ
        else process.env.TZ = before
    })

    test('the time zone applies', () => {
        const found = [new Date(2027, 0, 15), new Date(2027, 6, 15)].map(d => d.getTimezoneOffset())
        expect(found).toEqual(offsets)
    })

    test.each<[SeedDate, string, string]>([
        [{ days: 0 }, '2027-07-01', '2027-07-01'],
        [{ days: 1 }, '2026-12-31', '2027-01-01'],
        [{ days: -1 }, '2027-03-01', '2027-02-28'],
        [{ days: -1 }, '2028-03-01', '2028-02-29'],
        [{ months: -1, day: 'end' }, '2027-03-31', '2027-02-28'],
        [{ months: -1, day: 'end' }, '2028-03-15', '2028-02-29'],
        [{ months: -1, day: 10 }, '2027-01-01', '2026-12-10'],
        [{ months: -13, day: 28 }, '2027-01-31', '2025-12-28'],
        [{ months: 1, day: 1 }, '2027-12-31', '2028-01-01'],
        [{ years: -2, month: 8, day: 15 }, '2027-01-01', '2025-08-15'],
        [{ years: -6, month: 9, day: 30 }, '2026-12-01', '2020-09-30'],
        [{ years: -1, month: 2, day: 28 }, '2028-02-29', '2027-02-28'],
    ])('%j from %s is %s', (date, anchor, day) => {
        expect(seedDay(date, anchor)).toBe(day)
    })

    test('an instant is the local time, in milliseconds since 1970 UTC', () => {
        const date: SeedDate = { days: -1, hour: 10, minute: 42 }
        expect(seedInstant(date, '2027-01-15')).toBe(new Date(2027, 0, 14, 10, 42).getTime())
        expect(seedInstant(date, '2027-01-15')).toBe(
            Date.UTC(2027, 0, 14, 10, 42) + offsets[0] * 60_000
        )
        expect(seedInstant({ days: 0 }, '2027-07-15')).toBe(
            Date.UTC(2027, 6, 15) + offsets[1] * 60_000
        )
    })

    // Node is right here. packages/core/server/seed-runtime.test.ts has the same test in the engine of the server.
    test('each half hour near a change of the clocks is the time that Node gives', () => {
        // The changes of 2027 in both zones, with the day before and after
        const changes = [
            [3, 14],
            [4, 4],
            [9, 26],
            [11, 7],
        ]
        for (const [month, change] of changes) {
            for (const day of [change - 1, change, change + 1]) {
                for (let half = 0; half < 48; half++) {
                    const [hour, minute] = [Math.floor(half / 2), (half % 2) * 30]
                    expect(
                        seedInstant({ years: 0, month, day, hour, minute }, '2027-01-15'),
                        `${month}-${day} ${hour}:${minute}`
                    ).toBe(new Date(2027, month - 1, day, hour, minute).getTime())
                }
            }
        }
    })

    test('a Date for a text has the local day', () => {
        const date = seedDate({ months: -1, day: 1 }, '2027-03-15')
        expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([
            2027, 1, 1, 0,
        ])
    })

    test('the anchor of a time is its local day', () => {
        expect(seedToday(new Date(2027, 6, 1, 0, 0))).toBe('2027-07-01')
        expect(seedToday(new Date(2027, 6, 1, 23, 59))).toBe('2027-07-01')
    })

    test('each descriptor gives a real day from each anchor, in the order of the offsets', () => {
        const anchors = sweepAnchors()
        expect(anchors.length).toBeGreaterThanOrEqual(24)
        expect(anchors).toEqual(
            expect.arrayContaining(['2027-01-01', '2027-07-01', '2027-02-28', '2028-12-31'])
        )
        const descriptors: SeedDate[] = [
            { days: -400 },
            { days: 90 },
            { months: -13, day: 1 },
            { months: -1, day: 28 },
            { years: -6, month: 9, day: 15 },
            { years: -2, month: 12, day: 31 },
        ]
        for (const anchor of anchors) {
            const day = (date: SeedDate) => seedDay(date, anchor)
            for (const date of descriptors) expect(isSeedAnchor(day(date))).toBe(true)
            const inOrder = [
                day({ months: -1, day: 'end' }),
                day({ months: 0, day: 1 }),
                anchor,
                day({ months: 0, day: 'end' }),
                day({ months: 1, day: 1 }),
            ]
            expect(inOrder.toSorted()).toEqual(inOrder)
            expect(day({ days: 0 })).toBe(anchor)
            expect(day({ days: -1 }) < anchor && anchor < day({ days: 1 })).toBe(true)
            // The local day of the instant is the day, also on a day when the clocks change
            expect(seedToday(new Date(seedInstant({ days: 0, hour: 12 }, anchor)))).toBe(anchor)
        }
    })
})

test.each<[SeedDate, RegExp]>([
    [{ months: -1, day: 29 }, /day/],
    [{ months: -1, day: 0 }, /day/],
    [{ months: 0.5, day: 1 }, /months/],
    [{ years: -1, month: 2, day: 29 }, /29 February/],
    [{ years: -1, month: 4, day: 31 }, /day 31 does not exist in month 4/],
    [{ years: -1, month: 13, day: 1 }, /month/],
    [{ years: 0.5, month: 1, day: 1 }, /years/],
    [{ days: 1.5 }, /days/],
    [{ days: Number.NaN }, /days/],
    [{ days: 0, hour: 24 }, /hour/],
    [{ days: 0, minute: 60 }, /minute/],
    [{ days: 1, months: 1, day: 5 }, /not \{day, days, months\}/],
    [{ days: 1, day: 5 }, /not \{day, days\}/],
    [{ months: 1, month: 2, day: 5 }, /not \{day, month, months\}/],
    [{ years: 0, months: 1, month: 2, day: 5 }, /not \{day, month, months, years\}/],
])('%j is refused', (date, message) => {
    expect(() => seedInstant(date, '2027-01-15')).toThrow(message)
    // A time that is wrong is an error of the seed also where only the day is read
    expect(() => seedDay(date, '2027-01-15')).toThrow(message)
})

test.each(['2027-02-30', '27-01-15', ''])('the anchor "%s" is refused', anchor => {
    expect(() => seedDay({ days: 0 }, anchor)).toThrow(/anchor/)
})

test('an anchor is a real YYYY-MM-DD day', () => {
    expect(isSeedAnchor('2028-02-29')).toBe(true)
    for (const value of ['2027-02-29', '2027-1-5', '2027-01-15T00:00', '', null, 20270115]) {
        expect(isSeedAnchor(value), String(value)).toBe(false)
    }
})
