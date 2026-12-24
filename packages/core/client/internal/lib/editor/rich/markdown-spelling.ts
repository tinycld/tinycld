/** The correct Markdown of a small part of a document, such as a code text or an address. */
import { CHARACTER_REFERENCE, readReference } from '@tinycld/core/shared/lib/markdown-references'

const PUNCTUATION = '!-\\/:-@[-`{-~'
/** A backslash that a reader takes as the start of an escape, or that would escape what comes after the part. */
const ESCAPING_BACKSLASH = `\\\\(?=[${PUNCTUATION}]|$)`

const TITLE_ESCAPES = new RegExp(`${ESCAPING_BACKSLASH}|"`, 'g')
const IMAGE_TEXT_ESCAPES = new RegExp(
    `${ESCAPING_BACKSLASH}|[[\\]\`]|(?=${CHARACTER_REFERENCE.source})&`,
    'g'
)
const ADDRESS_ESCAPES = new RegExp(ESCAPING_BACKSLASH, 'g')
const ESCAPED = new RegExp(`\\\\([${PUNCTUATION}])|${CHARACTER_REFERENCE.source}`, 'g')

/** Markdown has no newline in these parts, and a newline can cut the block or the table row. */
const withoutNewlines = (value: string) => value.replace(/\r\n?|\n/g, ' ')

/** The code span of CommonMark for a text. */
export function spellCode(value: string): string {
    const text = withoutNewlines(value)
    const fence = '`'.repeat(longestBacktickRun(text) + 1)
    // A reader removes one space from each side of a span that has a space on
    // both sides and is not all spaces. A backtick at an edge would join the
    // fence; the canonical spelling pads each span that holds one.
    const losesSpaces = text.startsWith(' ') && text.endsWith(' ') && text.trim() !== ''
    const needsPadding = losesSpaces || text.includes('`')
    const padding = needsPadding ? ' ' : ''
    return `${fence}${padding}${text}${padding}${fence}`
}

export function longestBacktickRun(text: string): number {
    const runs = text.match(/`+/g) ?? []
    return runs.reduce((longest, run) => Math.max(longest, run.length), 0)
}

export const spellTitle = (value: string) =>
    withoutNewlines(value).replace(TITLE_ESCAPES, match => `\\${match}`)

export const spellImageText = (value: string) =>
    withoutNewlines(value).replace(IMAGE_TEXT_ESCAPES, match => `\\${match}`)

/** For an image in a link, where the parser removes the backslash of each bracket before it reads the image. */
export const spellLinkedImageText = (value: string) =>
    spellImageText(value).replace(/\\[\\[\]]/g, ([, character]) => `&#${character.charCodeAt(0)};`)

/** The text of an image from its Markdown. */
export const readImageText = (markdown: string) =>
    markdown.replace(ESCAPED, (match, character?: string) => character ?? readReference(match))

function hasBalancedParentheses(value: string): boolean {
    let open = 0
    for (const character of value) {
        if (character === '(') open++
        if (character === ')') open--
        if (open < 0) return false
    }
    return open === 0
}

export function spellAddress(value: string): string {
    const escaped = value
        .replace(/\r/g, '%0D')
        .replace(/\n/g, '%0A')
        .replace(ADDRESS_ESCAPES, match => `\\${match}`)
    const isPlain = !/[\s<>]/.test(value) && hasBalancedParentheses(value)
    return isPlain ? escaped : `<${escaped.replace(/[<>]/g, match => `\\${match}`)}>`
}

/*
 * A parser ends a table cell at a pipe that has an even number of backslashes before it, and removes one backslash from
 * an odd number. So each spelling writes an odd number: an even one loses the next cell.
 */

/** For a part where each backslash before a pipe is written two times already. */
export const spellPipes = (value: string) => value.replaceAll('|', '\\|')

/**
 * For a code text, where a reader takes each backslash as it is. No Markdown gives an odd number of them before a pipe
 * in a cell. So each one is written two times, as in a normal text, and `readCellCode` makes one of the two. Another
 * reader shows both.
 */
export const spellCodePipes = (value: string) =>
    value.replace(/(\\*)\|/g, (_match, backslashes: string) => `${backslashes.repeat(2)}\\|`)

/** The code text of a table cell. The parser removed the one backslash of each pipe before. */
export const readCellCode = (value: string) =>
    value.replace(/(\\+)\|/g, (_match, run: string) => `${run.slice(run.length / 2)}|`)
