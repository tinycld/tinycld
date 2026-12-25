import { bucketsOf, daysOfBucket } from '@tinycld/core/server/internal/reports/engine/run/buckets'
import { expect, test } from 'vitest'

const days = { from: '2025-11-30', to: '2026-02-01' }

test.each([
    ['month', 1, ['2025-11', '2025-12', '2026-01', '2026-02'], 4],
    ['quarter', 1, ['2025-Q4', '2026-Q1'], 2],
    ['year', 1, ['2025', '2026'], 2],
    ['fiscalYear', 1, [2025, 2026], 2],
    ['fiscalYear', 7, [2026], 1],
    ['day', 1, ['2025-11-30', '2025-12-01', '2025-12-02', '2025-12-03'], 64],
] as const)('the periods by %s, with a fiscal year from month %i', (bucket, start, keys, count) => {
    expect(bucketsOf(bucket, days, start, 4)).toEqual({ keys, count })
})

test('a range that ends before it starts has no periods', () => {
    const none = { keys: [], count: 0 }
    expect(bucketsOf('month', { from: days.to, to: days.from }, 1, 4)).toEqual(none)
    expect(bucketsOf('month', { from: '', to: days.to }, 1, 4)).toEqual(none)
})

test.each([
    ['day', '2024-02-29', 1, '2024-02-29', '2024-02-29'],
    ['month', '2024-02', 1, '2024-02-01', '2024-02-29'],
    ['quarter', '2025-Q4', 1, '2025-10-01', '2025-12-31'],
    ['year', '2025', 1, '2025-01-01', '2025-12-31'],
    ['fiscalYear', 2026, 1, '2026-01-01', '2026-12-31'],
    ['fiscalYear', 2026, 7, '2025-07-01', '2026-06-30'],
] as const)('the days of a %s', (bucket, key, start, from, to) => {
    expect(daysOfBucket(bucket, key, start)).toEqual({ from, to })
})

test('the key of a blank date is no period', () => {
    for (const bucket of ['day', 'month', 'quarter', 'year', 'fiscalYear'] as const) {
        expect(daysOfBucket(bucket, null, 1)).toBeUndefined()
        expect(daysOfBucket(bucket, '', 1)).toBeUndefined()
    }
})
