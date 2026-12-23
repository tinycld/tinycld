import { nextRun, parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'
import { describe, expect, it } from 'vitest'

function cron(text: string) {
    const parsed = parseCron(text)
    if (!parsed) throw new Error(`'${text}' does not parse`)
    return parsed
}

const next = (text: string, after: number) => nextRun(cron(text), after)

const sorted = (set: ReadonlySet<number>) => [...set].sort((a, b) => a - b)

describe('parseCron', () => {
    it('reads numbers, lists, ranges and steps', () => {
        const parsed = cron('1,2,5,7,40-50/2 3,4,8-16/3,7 5,6,20-30/3,1 1,4,5-10/2 1,2-5/2')
        expect(sorted(parsed.minutes)).toEqual([1, 2, 5, 7, 40, 42, 44, 46, 48, 50])
        expect(sorted(parsed.hours)).toEqual([3, 4, 7, 8, 11, 14])
        expect(sorted(parsed.days)).toEqual([1, 5, 6, 20, 23, 26, 29])
        expect(sorted(parsed.months)).toEqual([1, 4, 5, 7, 9])
        expect(sorted(parsed.weekdays)).toEqual([1, 2, 4])
    })

    it('starts a step of * at the lowest value', () => {
        const parsed = cron('*/2 */3 */5 */4 */2')
        expect(sorted(parsed.hours)).toEqual([0, 3, 6, 9, 12, 15, 18, 21])
        expect(sorted(parsed.days)).toEqual([1, 6, 11, 16, 21, 26, 31])
        expect(sorted(parsed.months)).toEqual([1, 5, 9])
        expect(sorted(parsed.weekdays)).toEqual([0, 2, 4, 6])
        expect(parsed.minutes.size).toBe(30)
    })

    it.each([
        ['@yearly', '0 0 1 1 *'],
        ['@annually', '0 0 1 1 *'],
        ['@monthly', '0 0 1 * *'],
        ['@weekly', '0 0 * * 0'],
        ['@daily', '0 0 * * *'],
        ['@midnight', '0 0 * * *'],
        ['@hourly', '0 * * * *'],
    ])('reads %s as %s', (name, text) => {
        expect(parseCron(name)).toEqual(cron(text))
    })

    it.each(['05 00 01 01 00', '+5 * * * *', '* * * * */6', '*/59 * * * *'])('accepts %j', text => {
        expect(parseCron(text)).not.toBeNull()
    })

    it.each([
        '',
        'invalid',
        'not a cron',
        'x',
        '* * * *',
        '* * * * * *',
        ' * * * * *',
        '* * * * * ',
        '*  * * * *',
        '*\t* * * *',
        '@Daily',
        '@reboot',
        '2/3 * * * *',
        '1-5/0 * * * *',
        '*/60 * * * *',
        '*/13 * * * */7',
        '1/2/3 * * * *',
        '1-2-3 * * * *',
        '5-1 * * * *',
        '1, * * * *',
        '-1 * * * *',
        '1.5 * * * *',
        '1e1 * * * *',
        '60 * * * *',
        '61 * * * *',
        '* -1 * * *',
        '* 24 * * *',
        '* * 0 * *',
        '* * 32 * *',
        '* * * 0 *',
        '* * * 13 *',
        '* * * jan *',
        '* * * * -1',
        '* * * * 7',
        '* * * * mon',
        '* * ? * *',
        '* * L * *',
    ])('refuses %j', text => {
        expect(parseCron(text)).toBeNull()
    })

    it.each([
        '0 0 31 2 *',
        '0 0 30 2 *',
        '0 0 31 4,6,9,11 *',
        '0 0 30,31 2 1',
    ])('refuses %j, which never runs', text => {
        expect(parseCron(text)).toBeNull()
    })

    it('reads a long list in time', () => {
        expect(parseCron(`${'1,'.repeat(20_000)}x * * * *`)).toBeNull()
    })
})

describe('nextRun', () => {
    it('gives the first time strictly after', () => {
        const eight = Date.UTC(2026, 11, 28, 8)
        expect(next('0 8 * * 1', Date.UTC(2026, 11, 22, 9))).toBe(eight)
        expect(next('0 8 * * 1', eight - 1)).toBe(eight)
        expect(next('0 8 * * 1', eight)).toBe(Date.UTC(2027, 0, 4, 8))
        expect(next('* * * * *', eight)).toBe(eight + 60_000)
        expect(next('* * * * *', eight + 59_999)).toBe(eight + 60_000)
    })

    it('steps over the end of an hour, a day, a month and a year', () => {
        expect(next('*/15 * * * *', Date.UTC(2026, 11, 31, 23, 45))).toBe(Date.UTC(2027, 0, 1))
        expect(next('30 6 * * *', Date.UTC(2026, 3, 30, 7))).toBe(Date.UTC(2026, 4, 1, 6, 30))
        expect(next('0 0 31 * *', Date.UTC(2026, 0, 31))).toBe(Date.UTC(2026, 2, 31))
        expect(next('59 23 31 12 *', Date.UTC(2026, 11, 31, 23, 59))).toBe(
            Date.UTC(2027, 11, 31, 23, 59)
        )
    })

    // The old scheduler wanted both, not one of the two as other crons do
    it('wants the day of the month and the day of the week together', () => {
        expect(next('0 0 13 * 5', Date.UTC(2026, 0, 1))).toBe(Date.UTC(2026, 1, 13))
        expect(next('0 0 13 * 5', Date.UTC(2026, 1, 13))).toBe(Date.UTC(2026, 2, 13))
        expect(next('0 0 13 * 5', Date.UTC(2026, 2, 13))).toBe(Date.UTC(2026, 10, 13))
    })

    it('waits for a leap day', () => {
        expect(next('0 0 29 2 *', Date.UTC(2026, 0, 1))).toBe(Date.UTC(2028, 1, 29))
        expect(next('0 0 29 2 *', Date.UTC(2096, 1, 29))).toBe(Date.UTC(2104, 1, 29))
    })

    // The longest waits that a schedule can have
    it('waits years for one date on one weekday', () => {
        expect(next('0 0 1 1 1', Date.UTC(2091, 0, 1))).toBe(Date.UTC(2103, 0, 1))
        expect(next('0 0 29 2 1', Date.UTC(2072, 1, 29))).toBe(Date.UTC(2112, 1, 29))
    })

    it('stops after 40 years, for a schedule that parseCron refuses', () => {
        const never = { ...cron('0 0 1 2 *'), days: new Set([31]) }
        expect(() => nextRun(never, Date.UTC(2026, 0, 1))).toThrow('40 years')
    })
})
