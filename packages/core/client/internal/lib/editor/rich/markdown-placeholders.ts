/**
 * Characters that stand for other text while the library writes the Markdown. They are of the private use area, and the
 * document holds none of them, so the library changes none of them and each one can be found again in its text.
 */
import type { JSONContent } from '@tiptap/core'

const PRIVATE_USE_FIRST = 0xe000
const PRIVATE_USE_LAST = 0xf8ff
const LEAD_COUNT = 100

/** What a marker character says about its place. */
export interface Markers {
    /** The start of the first line of a paragraph. */
    firstLine: string
    /** The same, in a list item whose first line the parser never reads as a list with letters. */
    firstLineOfItem: string
    /** In an item with no text whose line needs an empty line before it. */
    emptyLineBefore: string
    /** In an item with no text that must have no space after its bullet or number. */
    noSpaceBefore: string
    /** The start of a later line of a paragraph. */
    nextLine: string
    /** A line of a paragraph of many lines in a list item. A parser reads such a line in another way. */
    nextLineInList: string
    /** The same, in the first paragraph of a list item, which the library does not indent. */
    nextLineOfItem: string
    /** The start of the text of a heading. */
    heading: string
    /** After the text of a code block, one time for each backtick that its closing fence needs more. */
    longerFence: string
}

export interface Placeholders {
    markers: Markers
    /** The placeholder of a text that the Markdown must hold as it is. */
    placeholderFor: (spelling: string) => string
    /** Puts each spelling back. */
    restore: (markdown: string) => string
}

export function createPlaceholders(source: JSONContent): Placeholders {
    const used = new Set(JSON.stringify(source).match(/[\uE000-\uF8FF]/g))
    const free: string[] = []
    for (let code = PRIVATE_USE_FIRST; code <= PRIVATE_USE_LAST; code++) {
        const character = String.fromCharCode(code)
        if (!used.has(character)) free.push(character)
    }
    const next = () => free.shift() ?? ''
    const markers: Markers = {
        firstLine: next(),
        firstLineOfItem: next(),
        emptyLineBefore: next(),
        noSpaceBefore: next(),
        nextLine: next(),
        nextLineInList: next(),
        nextLineOfItem: next(),
        heading: next(),
        longerFence: next(),
    }
    const leads = free.slice(0, LEAD_COUNT)
    const digits = free.slice(LEAD_COUNT)
    if (digits.length < 2) throw new Error('the document uses all private use characters')

    const placeholders = new Map<string, string>()
    const spellings = new Map<string, string>()

    /**
     * One lead character, and then digits. The placeholder is as long as the spelling: this keeps the column widths
     * that the library computes for a table.
     */
    function placeholderFor(spelling: string): string {
        const known = placeholders.get(spelling)
        if (known) return known
        let rest = placeholders.size
        let placeholder = leads[rest % leads.length]
        rest = Math.floor(rest / leads.length)
        while (placeholder.length < spelling.length) {
            placeholder += digits[rest % digits.length]
            rest = Math.floor(rest / digits.length)
        }
        if (spellings.has(placeholder)) {
            throw new Error('the document has too many distinct parts to escape')
        }
        placeholders.set(spelling, placeholder)
        spellings.set(placeholder, spelling)
        return placeholder
    }

    const pattern = new RegExp(`[${leads.join('')}][${digits.join('')}]*`, 'g')

    return {
        markers,
        placeholderFor,
        restore: markdown => markdown.replace(pattern, found => spellings.get(found) ?? found),
    }
}
