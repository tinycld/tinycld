import {
    isInSearchLimits,
    MAX_SEARCH_TERMS,
    MAX_SEARCH_TEXT_BYTES,
} from '@tinycld/core/shared/lib/search/request-limits'
import { expect, test } from 'vitest'

const terms = (count: number, term = 'a') => Array.from({ length: count }, () => term)

test('the limits are those of Ferrobase', () => {
    expect([MAX_SEARCH_TERMS, MAX_SEARCH_TEXT_BYTES]).toEqual([16, 256])
})

test.each<[string, string[], string[], boolean]>([
    ['no term', [], [], false],
    ['an excluded term alone', [], ['a'], true],
    ['16 terms', terms(8), terms(8), true],
    ['17 terms', terms(9), terms(8), false],
    ['a text of 256 bytes', ['é'.repeat(128)], [], true],
    ['a text of 257 bytes', [`a${'é'.repeat(128)}`], [], false],
    // The index gets `"aaa" aaa`: two quotes and a space more than the terms
    ['terms and signs of 256 bytes', ['a'.repeat(126), 'a'.repeat(127)], [], true],
    ['terms and signs of 257 bytes', terms(2, 'a'.repeat(127)), [], false],
    ['a long term of only white space', ['a', ' '.repeat(257)], [], false],
])('%s', (_case, include, exclude, isInLimits) => {
    expect(isInSearchLimits({ include, exclude })).toBe(isInLimits)
})
