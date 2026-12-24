import {
    answersIssue,
    isTooLargeToRead,
    MAX_ANSWERS_BYTES,
} from '@tinycld/core/shared/internal/lib/web-forms/submission'
import { describe, expect, test } from 'vitest'

test('answers that no submit takes are a problem of the longest one', () => {
    expect(answersIssue({ name: 'Ann', story: 'x'.repeat(1000) })).toBeNull()
    const issue = { path: ['story'], message: 'The answers are too long' }
    expect(answersIssue({ name: 'Ann', story: 'x'.repeat(MAX_ANSWERS_BYTES) })).toEqual(issue)
    // Bytes count, not characters
    expect(answersIssue({ name: 'Ann', story: 'é'.repeat(MAX_ANSWERS_BYTES / 2) })).toEqual(issue)
    const rows = Array.from({ length: 5_001 }, () => ({}))
    expect(answersIssue({ name: 'Ann', story: rows })).toEqual(issue)
})

const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)
const list = (item: string, count: number) => `[${Array.from({ length: count }, () => item)}]`

describe('a text is too large to read', () => {
    test('past 16 lists or objects inside each other', () => {
        expect(isTooLargeToRead(nested(16))).toBe(false)
        expect(isTooLargeToRead(nested(17))).toBe(true)
        expect(isTooLargeToRead('{"a":'.repeat(17))).toBe(true)
    })

    test('past 5,000 objects', () => {
        expect(isTooLargeToRead(list('{}', 5_000))).toBe(false)
        expect(isTooLargeToRead(list('{}', 5_001))).toBe(true)
    })

    test('past 20,000 values', () => {
        // The `[` is one, and each `,` one more
        expect(isTooLargeToRead(list('1', 20_000))).toBe(false)
        expect(isTooLargeToRead(list('1', 20_001))).toBe(true)
        expect(isTooLargeToRead(list('[]', 10_001))).toBe(true)
    })

    test('but not for what is in a string', () => {
        const marks = '[{,'.repeat(20_000)
        expect(isTooLargeToRead(JSON.stringify({ a: marks, [marks]: `"${marks}\\` }))).toBe(false)
        // The string ends here, and what follows counts
        expect(isTooLargeToRead(`["\\\\",${nested(16)}]`)).toBe(true)
    })
})
