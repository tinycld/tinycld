import {
    listText,
    problemOf,
    resultNotes,
} from '@tinycld/core/client/internal/lib/search/search-texts'
import { describe, expect, it } from 'vitest'

const terms = (count: number) => Array.from({ length: count }, () => 'word')

describe('problemOf', () => {
    it.each([
        ['no text', [], [], 'short'],
        ['one character', ['a'], [], 'short'],
        ['only a term to leave out', [], ['draft'], 'short'],
        ['two characters', ['ab'], [], null],
        ['16 words', terms(10), terms(6), null],
        ['17 words', terms(10), terms(7), 'limits'],
        ['a word of 257 characters', ['a'.repeat(257)], [], 'limits'],
        ['too many words to leave out', [], terms(17), 'limits'],
    ])('%s', (_case, include, exclude, problem) => {
        expect(problemOf({ include, exclude })).toBe(problem)
    })
})

const NOTHING = { rows: [], failed: [], tooMany: [], more: [] }
const row = { id: '1', title: 'Plan', at: null, package: 'cogs' }

describe('listText', () => {
    const settled = { problem: null, isSearching: false, result: NOTHING }

    it.each([
        ['a short text', { ...settled, problem: 'short' }, 'Type at least 2 characters'],
        ['too many words', { ...settled, problem: 'limits' }, 'Use 1 to 16 short words.'],
        ['a search that runs', { ...settled, isSearching: true }, 'Searching…'],
        ['no rows', settled, 'No results.'],
        ['rows', { ...settled, result: { ...NOTHING, rows: [row] } }, ''],
        // "No results" is not known then, and the note says why
        ['a package that failed', { ...settled, result: { ...NOTHING, failed: ['cogs'] } }, ''],
        ['too many matches', { ...settled, result: { ...NOTHING, tooMany: ['cogs'] } }, ''],
    ] as const)('for %s', (_case, state, text) => {
        expect(listText(state)).toBe(text)
    })
})

describe('resultNotes', () => {
    const labelOf = (name: string) => name.toUpperCase()

    it('says nothing for a full result', () => {
        expect(resultNotes({ ...NOTHING, rows: [row] }, labelOf)).toEqual([])
    })

    it('names the packages of each kind', () => {
        const result = { rows: [row], failed: ['a', 'b'], tooMany: ['c'], more: ['d', 'e'] }
        expect(resultNotes(result, labelOf)).toEqual([
            'Could not search A, B — results may be incomplete',
            'Too many matches in C. Use more words, or rarer words.',
            'D, E have more results. Use more words to find them.',
        ])
    })

    it('has the verb for one package', () => {
        expect(resultNotes({ ...NOTHING, more: ['d'] }, labelOf)).toEqual([
            'D has more results. Use more words to find them.',
        ])
    })
})
