import { cleanTerms } from '@tinycld/core/shared/internal/lib/search/clean-term'
import type { SearchRequest } from '@tinycld/core/shared/lib/search/types'

const quoted = (term: string) => `"${term}"`

/**
 * The text of the request for the search index. Use it with `prefix: true`: the last included term then also matches the
 * start of a word.
 *
 * The excluded terms are first, because the prefix applies only to the last term, and only when it has no quotes. A last
 * term with white space has quotes and so no prefix: without them, its words would match in any place.
 */
export function searchText({
    include,
    exclude,
}: Pick<SearchRequest, 'include' | 'exclude'>): string {
    const included = cleanTerms(include)
    const last = included.pop()
    const parts = [...cleanTerms(exclude).map(term => `-${quoted(term)}`), ...included.map(quoted)]
    if (last !== undefined) parts.push(last.includes(' ') ? quoted(last) : last)
    return parts.join(' ')
}
