import type { SearchResult } from '@tinycld/core/shared/internal/lib/search/run-search'
import { isInSearchLimits, MAX_SEARCH_TERMS } from '@tinycld/core/shared/lib/search/request-limits'
import type { SearchRequest } from '@tinycld/core/shared/lib/search/types'

const MIN_LENGTH = 2

/** Why no package gets a call for these terms. */
export type SearchProblem = 'short' | 'limits'

export function problemOf(terms: Pick<SearchRequest, 'include' | 'exclude'>): SearchProblem | null {
    const hasTerms = terms.include.length + terms.exclude.length > 0
    if (hasTerms && !isInSearchLimits(terms)) return 'limits'
    return terms.include.join(' ').length < MIN_LENGTH ? 'short' : null
}

type Result = { readonly [Key in keyof SearchResult]: Readonly<SearchResult[Key]> }

interface ListState {
    problem: SearchProblem | null
    isSearching: boolean
    result: Result
}

/** The one text in place of the rows, or an empty text when the rows or the notes say enough. */
export function listText({ problem, isSearching, result }: ListState): string {
    if (problem === 'short') return `Type at least ${MIN_LENGTH} characters`
    if (problem === 'limits') return `Use 1 to ${MAX_SEARCH_TERMS} short words.`
    if (result.rows.length > 0) return ''
    if (isSearching) return 'Searching…'
    const isKnown = result.failed.length === 0 && result.tooMany.length === 0
    return isKnown ? 'No results.' : ''
}

/** What the rows do not tell: the packages whose rows are absent or not complete. */
export function resultNotes(result: Result, labelOf: (name: string) => string): string[] {
    const { failed, tooMany, more } = result
    const list = (names: readonly string[]) => names.map(labelOf).join(', ')
    const notes: string[] = []
    if (failed.length > 0) {
        notes.push(`Could not search ${list(failed)} — results may be incomplete`)
    }
    if (tooMany.length > 0) {
        notes.push(`Too many matches in ${list(tooMany)}. Use more words, or rarer words.`)
    }
    if (more.length > 0) {
        const verb = more.length === 1 ? 'has' : 'have'
        notes.push(`${list(more)} ${verb} more results. Use more words to find them.`)
    }
    return notes
}
