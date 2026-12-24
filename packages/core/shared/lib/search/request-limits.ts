import { searchText } from '@tinycld/core/shared/lib/search/search-text'
import type { SearchRequest } from '@tinycld/core/shared/lib/search/types'

// Ferrobase has the same two limits for a search

/** The most terms of a request, with the excluded ones. */
export const MAX_SEARCH_TERMS = 16
/** The most bytes of the text that `searchText` makes, with its quotes, hyphens and spaces. */
export const MAX_SEARCH_TEXT_BYTES = 256

/** If the search function of a package takes these terms. Ask it before a search: each package refuses other terms. */
export function isInSearchLimits(request: Pick<SearchRequest, 'include' | 'exclude'>): boolean {
    const terms = [...request.include, ...request.exclude]
    if (terms.length === 0 || terms.length > MAX_SEARCH_TERMS) return false
    // A text has at least as many bytes as its length. So a very long term is refused here, before any work on it
    if (terms.some(term => term.length > MAX_SEARCH_TEXT_BYTES)) return false
    return new TextEncoder().encode(searchText(request)).length <= MAX_SEARCH_TEXT_BYTES
}
