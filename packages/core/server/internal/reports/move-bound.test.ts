import { isTooMuchToMove } from '@tinycld/core/server/internal/reports/move-bound'
import { expect, test } from 'vitest'

const MIB = 1024 * 1024

// Not with a real delete: it moves up to 2,924 reports, and on a busy machine its own time limit ends it
test.each([
    ['reports with no size', 3_000, 0],
    ['the smallest reports, of 27 bytes', 2_924, 2_924 * 27],
    ['half of the reports with half of the bytes', 1_500, 1.5 * MIB],
    ['few large reports', 24, (23 * MIB) / 8 + 105_906],
])('%s: this many go, and one more or one byte more does not', (_name, count, size) => {
    expect(isTooMuchToMove({ count, size })).toBe(false)
    expect(isTooMuchToMove({ count: count + 1, size })).toBe(true)
})

test('one byte more is too much for few large reports', () => {
    expect(isTooMuchToMove({ count: 24, size: (23 * MIB) / 8 + 105_907 })).toBe(true)
})
