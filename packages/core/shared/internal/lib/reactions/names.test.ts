import { formatReactors } from '@tinycld/core/shared/internal/lib/reactions/names'
import { describe, expect, it } from 'vitest'

describe('formatReactors', () => {
    it('names one person', () => {
        expect(formatReactors(['Robin'], '👍')).toBe('Robin reacted 👍')
    })

    it('joins two with "and", not a comma', () => {
        expect(formatReactors(['Robin', 'Sam'], '👍')).toBe('Robin and Sam reacted 👍')
    })

    it('lists up to three in full', () => {
        expect(formatReactors(['Robin', 'Sam', 'Ali'], '🚀')).toBe('Robin, Sam and Ali reacted 🚀')
    })

    it('counts the rest beyond three', () => {
        expect(formatReactors(['Robin', 'Sam', 'Ali', 'Kim', 'Jo'], '👍')).toBe(
            'Robin, Sam, Ali and 2 others reacted 👍'
        )
    })

    it('says "other", singular, for exactly one more', () => {
        expect(formatReactors(['Robin', 'Sam', 'Ali', 'Kim'], '👍')).toBe(
            'Robin, Sam, Ali and 1 other reacted 👍'
        )
    })

    it('names the caller "You", first', () => {
        // Your own reaction is the one you are most likely checking, and
        // reading your own name back is odd.
        expect(formatReactors(['Robin', 'Sam'], '👍', { selfIndex: 1 })).toBe(
            'You and Robin reacted 👍'
        )
    })

    it('keeps the others in order when the caller is pulled out', () => {
        expect(formatReactors(['Robin', 'Sam', 'Ali', 'Kim'], '👍', { selfIndex: 2 })).toBe(
            'You, Robin, Sam and 1 other reacted 👍'
        )
    })

    it('ignores a selfIndex that is not present', () => {
        expect(formatReactors(['Robin'], '👍', { selfIndex: -1 })).toBe('Robin reacted 👍')
    })

    it('returns nothing for nobody', () => {
        expect(formatReactors([], '👍')).toBe('')
    })
})
