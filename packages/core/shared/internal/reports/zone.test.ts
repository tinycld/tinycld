import { expect, test } from 'vitest'
import { dayBounds, type Zone, zoneProblem } from './zone'

const HOUR = 3_600_000
const at = (text: string) => Date.parse(text)
const newYork: Zone = {
    name: 'America/New_York',
    changes: [
        [at('2025-11-02T06:00Z'), -300],
        [at('2026-03-08T07:00Z'), -240],
        [at('2026-11-01T06:00Z'), -300],
    ],
}

test.each([
    ['2026-03-08', '2026-03-08T05:00Z', 23],
    ['2026-11-01', '2026-11-01T04:00Z', 25],
    ['2026-03-07', '2026-03-07T05:00Z', 24],
    ['2030-07-01', '2030-07-01T05:00Z', 24],
    // Before the first change its offset holds
    ['2020-07-01', '2020-07-01T05:00Z', 24],
])('%s starts at %s and has %d hours', (day, start, hours) => {
    expect(dayBounds(day, newYork)).toEqual([at(start), at(start) + hours * HOUR])
})

test('with no zone a day is one of UTC', () => {
    const start = at('2026-03-08T00:00Z')
    expect(dayBounds('2026-03-08')).toEqual([start, start + 24 * HOUR])
})

// The clock went from 24:00 on September 5 to 01:00
test('a day starts at its first instant when the change skips midnight', () => {
    const santiago: Zone = {
        name: 'America/Santiago',
        changes: [
            [at('2026-04-05T03:00Z'), -240],
            [at('2026-09-06T04:00Z'), -180],
        ],
    }
    expect(dayBounds('2026-09-06', santiago)).toEqual([
        at('2026-09-06T04:00Z'),
        at('2026-09-07T03:00Z'),
    ])
})

// The clock went back from 24:00 to 23:00, so the day before has 25 hours
test('a day starts one time when the change repeats the hour before midnight', () => {
    const santiago: Zone = {
        name: 'America/Santiago',
        changes: [
            [at('2025-09-07T04:00Z'), -180],
            [at('2026-04-05T03:00Z'), -240],
        ],
    }
    expect(dayBounds('2026-04-04', santiago)).toEqual([
        at('2026-04-04T03:00Z'),
        at('2026-04-05T04:00Z'),
    ])
})

test('a day that a zone never had is empty', () => {
    const apia: Zone = {
        name: 'Pacific/Apia',
        changes: [
            [at('2011-09-24T14:00Z'), -600],
            [at('2011-12-30T10:00Z'), 840],
        ],
    }
    const [start, end] = dayBounds('2011-12-30', apia)
    expect(end).toBe(start)
})

test('a text that is no day is refused', () => {
    expect(() => dayBounds('2026-02-30')).toThrow('is no day')
})

test.each<[string, Zone['changes'], string | null]>([
    ['no change', [], null],
    [
        'the largest offsets',
        [
            [0, -840],
            [1, 840],
        ],
        null,
    ],
    ['600 changes', Array.from({ length: 600 }, (_, i) => [i, 0] as const), null],
    ['601 changes', Array.from({ length: 601 }, (_, i) => [i, 0] as const), 'at most 600'],
    [
        'a wrong order',
        [
            [1, 0],
            [0, 60],
        ],
        'not in order',
    ],
    [
        'one instant two times',
        [
            [1, 0],
            [1, 60],
        ],
        'not in order',
    ],
    ['an offset of 15 hours', [[0, 900]], 'at most 840'],
    ['a part of a minute', [[0, 0.5]], 'whole numbers'],
    ['no number', [[Number.NaN, 0]], 'whole numbers'],
])('%s', (_, changes, problem) => {
    const found = zoneProblem({ name: 'Zone', changes })
    if (problem === null) expect(found).toBeNull()
    else expect(found).toContain(problem)
})
