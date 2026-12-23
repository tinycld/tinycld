import { isTooDeep } from '@tinycld/core/shared/internal/lib/web-forms/submission'
import { expect, test } from 'vitest'

const nested = (depth: number) => '['.repeat(depth) + ']'.repeat(depth)

test('a text is too deep past 16 lists or objects inside each other', () => {
    expect(isTooDeep(nested(16))).toBe(false)
    expect(isTooDeep(nested(17))).toBe(true)
    expect(isTooDeep('{"a":'.repeat(17))).toBe(true)
    expect(isTooDeep(`[${'[],{},'.repeat(100)}1]`)).toBe(false)
})

test('a bracket in a string does not count', () => {
    const brackets = '['.repeat(100)
    expect(isTooDeep(JSON.stringify({ a: brackets, [brackets]: `"${brackets}\\` }))).toBe(false)
    // The string ends here, and what follows counts
    expect(isTooDeep(`["\\\\",${nested(16)}]`)).toBe(true)
})
