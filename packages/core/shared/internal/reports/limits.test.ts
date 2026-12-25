import {
    hasTooManyParts,
    MOST_DEFINITION_PARTS,
} from '@tinycld/core/shared/internal/reports/limits'
import { expect, test } from 'vitest'

test.each([
    ['numbers', 1, () => 0],
    ['null', 1, () => null],
    ['empty objects', 1, () => ({})],
    ['a list in a list', 2, () => [[]]],
    ['an object with a key', 3, () => ({ a: 'b' })],
])('%s: the limit counts the values and the keys', (_name, parts, make) => {
    // The list itself is one part
    const length = Math.floor((MOST_DEFINITION_PARTS - 1) / parts)
    const rest = Array.from({ length: MOST_DEFINITION_PARTS - 1 - length * parts }, () => true)
    const definition: unknown[] = [...Array.from({ length }, make), ...rest]
    expect(hasTooManyParts(definition)).toBe(false)
    expect(hasTooManyParts([...definition, false])).toBe(true)
})

test('a very deep list does not overflow the stack', () => {
    let deep: unknown[] = []
    for (let depth = 1; depth < MOST_DEFINITION_PARTS; depth += 1) deep = [deep]
    expect(hasTooManyParts(deep)).toBe(false)
    for (let depth = 0; depth < 1_000_000; depth += 1) deep = [deep]
    expect(hasTooManyParts(deep)).toBe(true)
})

test('a definition that is no object has one part', () => {
    expect(hasTooManyParts(null)).toBe(false)
    expect(hasTooManyParts('text')).toBe(false)
})
