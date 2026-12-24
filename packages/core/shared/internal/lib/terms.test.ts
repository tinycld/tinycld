import {
    isDeclined,
    newestDecision,
    type TermsDecision,
    termsStateOf,
    timeAfter,
} from '@tinycld/core/shared/internal/lib/terms'
import { describe, expect, test } from 'vitest'

const row = (id: string, version: string, at: number | null): TermsDecision => ({
    id,
    terms_version: version,
    decided_at: at,
})

describe('termsStateOf', () => {
    test.each([
        ['a package with no terms', undefined, null, 'none'],
        ['a package that dropped its terms', undefined, '1', 'none'],
        ['terms that nobody accepted', '1', null, 'pending'],
        ['the accepted version', '1', '1', 'accepted'],
        ['a new version', '2', '1', 'pending'],
        ['a version that came back after a newer one was accepted', '1', '2', 'pending'],
    ] as const)('%s', (_, version, accepted, state) => {
        expect(termsStateOf(version, accepted)).toBe(state)
    })
})

describe('newestDecision', () => {
    test('is the one with the last time, in each order of the rows', () => {
        const [first, second, third] = [row('c', '1', 1), row('a', '2', 2), row('b', '3', 3)]
        expect(newestDecision([first, second, third])).toBe(third)
        expect(newestDecision([third, first, second])).toBe(third)
        expect(newestDecision([])).toBeNull()
    })

    // The server never gives one time to two decisions of a package. If it did, both sides must still agree.
    test('is the same one for two rows with one time', () => {
        const [first, second] = [row('a', '1', 5), row('b', '2', 5)]
        expect(newestDecision([first, second])).toBe(second)
        expect(newestDecision([second, first])).toBe(second)
    })

    // The row of a client before the answer of the server
    test('is never a decision that the server did not take', () => {
        expect(newestDecision([row('b', '2', null)])).toBeNull()
        const taken = row('a', '1', 1)
        expect(newestDecision([taken, row('b', '2', null)])).toBe(taken)
    })
})

test('the time of a decision is after the one before, also when the clock is not', () => {
    expect(timeAfter(null, 100)).toBe(100)
    expect(timeAfter(row('a', '1', 40), 100)).toBe(100)
    expect(timeAfter(row('a', '1', 100), 100)).toBe(101)
    expect(timeAfter(row('a', '1', 900), 100)).toBe(901)
})

describe('isDeclined', () => {
    test('is for the present version only', () => {
        expect(isDeclined('1', [row('a', '1', 1)], null)).toBe(true)
        expect(isDeclined('2', [row('a', '1', 1)], null)).toBe(false)
        expect(isDeclined('1', [], null)).toBe(false)
    })

    test('ends with a later acceptance, so a version that comes back asks again', () => {
        const [declined, accepted] = [row('a', '1', 1), row('b', '2', 2)]
        expect(isDeclined('1', [declined], accepted)).toBe(false)
        expect(isDeclined('1', [declined, row('c', '1', 3)], accepted)).toBe(true)
    })
})
