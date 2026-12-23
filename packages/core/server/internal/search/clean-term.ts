// The engine splits a text at each white space of Unicode, which `\s` does not match in full. It refuses a control
// character and one half of a surrogate pair. None of them is a part of a word, so each one separates two words, as a
// quote does.
const SEPARATORS = /["\p{White_Space}\p{Cc}\p{Cs}]+/gu
const HYPHENS_AT_START = /^[- ]+/

/**
 * A term with nothing in it that has a use in the text of a search: no quote, no hyphen at the start, and only single
 * spaces. A term with nothing left is empty.
 */
export const cleanTerm = (term: string) =>
    term.replace(SEPARATORS, ' ').replace(HYPHENS_AT_START, '').trimEnd()

export const cleanTerms = (terms: readonly string[]) =>
    terms.map(cleanTerm).filter(term => term !== '')
