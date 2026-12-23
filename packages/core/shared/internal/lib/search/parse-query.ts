/** What the text of a search asks for. */
export interface ParsedQuery {
    /** The names of the packages to search. Empty is each package with a search. */
    chips: string[]
    /** Terms that must match. */
    include: string[]
    /** Terms that must not match. */
    exclude: string[]
    /**
     * The text after the chips, exactly as the user typed it. The input shows it. Do not make it from the terms or from
     * the length of the chips: a word can then get lost.
     */
    remainder: string
}

// The search index has a use for these characters, so a text that is only half typed, such as `foo AND `, would be an
// error there. They are taken out of each token.
const OPERATOR_CHARS = /[&|!"'()]/g

// Only a token that is exactly one of these is taken out. So `plan-NOT-final.docx` stays as it is.
const OPERATOR_WORD = /^(AND|OR|NOT)$/

/**
 * Reads the text of a search: the packages, the terms, and the text after the packages. `names` are the packages that
 * the user can choose.
 *
 * A name with a colon (`gizmos: budget`) is a chip only at the start of the text, before any other word, because the
 * screen shows the chips before the input. After another word it is a normal word. So `chipsToText(chips) + remainder`
 * is always the text of the user, and no word gets lost when the screen writes it back.
 *
 * A name with no colon is a normal word: "gizmos" then also finds a record with the title "gizmos server migration".
 */
export function parseQuery(input: string, names: readonly string[]): ParsedQuery {
    const known = new Set(names.map(name => name.toLowerCase()))
    const chips: string[] = []
    const include: string[] = []
    const exclude: string[] = []
    // The place in `input` where the text after the chips starts
    let remainderStart = 0
    let scanningChips = true

    for (const match of input.matchAll(/\S+/g)) {
        const rawToken = match[0]
        const tokenEnd = match.index + rawToken.length
        const cleanedToken = rawToken.replace(OPERATOR_CHARS, ' ').trim()
        if (!cleanedToken) continue

        if (scanningChips) {
            const candidate = cleanedToken.endsWith(':')
                ? cleanedToken.slice(0, -1).toLowerCase()
                : null
            if (candidate && known.has(candidate)) {
                if (!chips.includes(candidate)) chips.push(candidate)
                // One space too, because `chipsToText` writes one after each chip
                remainderStart = input[tokenEnd] === ' ' ? tokenEnd + 1 : tokenEnd
                continue
            }
            scanningChips = false
        }

        if (OPERATOR_WORD.test(cleanedToken)) continue

        if (cleanedToken.endsWith(':')) {
            const literal = cleanedToken.slice(0, -1)
            if (literal) include.push(literal)
            continue
        }

        // Only a hyphen at the start excludes: the one in `budget-2026` is a part of the word
        if (cleanedToken.startsWith('-')) {
            const term = cleanedToken.replace(/^-+/, '')
            if (term) exclude.push(term)
            continue
        }

        include.push(cleanedToken)
    }

    return { chips, include, exclude, remainder: input.slice(remainderStart) }
}
