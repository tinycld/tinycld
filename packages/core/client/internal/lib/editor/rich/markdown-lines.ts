/**
 * A text at the start of a line can look like a heading, a list, or another block. The library does not escape it. Only
 * the written line shows if it does: a bold `# x` is no heading. So the copy of the document has a marker at the start
 * of each line, and this file reads the line after it.
 */
import type { Markers } from './markdown-placeholders'

const HEADING_OR_BULLET = /^ {0,3}(?=(?:#{1,6}|[-+])(?:\s|$))/
/** `---` is a rule, and `--` after a line of text makes a heading of it. */
const DASHES = /^ {0,3}(?=-(?:[ \t]*-)*[ \t]*$)/
const EQUALS = /^ {0,3}(?==+[ \t]*$)/
/** The second line of a table. */
const TABLE_RULE = /^ {0,3}(?=[ \t|:]*-[ \t|:-]*$)(?=.*[|:])/
const NUMBER = /^ {0,3}\d+(?=[.)](?:\s|$))/
/** In a paragraph that is not in a list, only this number starts a list on a later line. */
const NUMBER_ONE = /^ {0,3}1(?=[.)](?:\s|$))/
/** The library also reads letters and roman numerals as the numbers of a list, such as in `Dr. Smith`. */
const LETTERS = /^ {0,3}(?:[ivxlcdm]+|[a-z]{1,2})(?=[.)]\s)/i
/** The parser ends a list item at such a line, also when it is no heading, as in `#tag`. */
const HASH = /^ {0,3}(?=#)/

const FIRST_LINE_OF_ITEM = [HEADING_OR_BULLET, DASHES, NUMBER]
const FIRST_LINE = [...FIRST_LINE_OF_ITEM, LETTERS]
const NEXT_LINE = [HEADING_OR_BULLET, DASHES, EQUALS, TABLE_RULE, NUMBER_ONE]
const NEXT_LINE_IN_LIST = [HASH, ...FIRST_LINE, EQUALS, TABLE_RULE]

/** Each pattern matches the part before the place of the backslash. */
function escapeStart(line: string, patterns: RegExp[]): string {
    for (const pattern of patterns) {
        const match = pattern.exec(line)
        if (match) return `${match[0]}\\${line.slice(match[0].length)}`
    }
    return line
}

/**
 * The library writes the later lines of the first paragraph of a list item with no indent. The parser cuts the first
 * characters of such a line, and ends the item if the rest looks like a heading, a rule or a fence. A code span is a
 * placeholder here.
 */
const BLOCK_SYNTAX_INSIDE = /#|([-*_])(?: *\1){2}|[\uE000-\uF8FF]/
const indentInItem = (line: string) => (BLOCK_SYNTAX_INSIDE.test(line) ? `  ${line}` : line)

/**
 * The library writes a line break as two spaces. A reader removes each space before the break, and a line of spaces ends
 * the paragraph. There the other spelling of a break is correct: a backslash.
 */
function spellBreaks(markdown: string, markers: Markers): string {
    const next = markers.nextLine + markers.nextLineInList + markers.nextLineOfItem
    const lineStart = markers.firstLine + markers.firstLineOfItem + next
    const pattern = new RegExp(`([${lineStart} \\t]) {2}(?=\\n[> ]*[${next}])`, 'g')
    return markdown.replace(pattern, '$1\\')
}

/** A reader removes the hashes at the end of a heading. */
const escapeLastHashes = (line: string) => line.replace(/(^|\s)(#+\s*)$/, '$1\\$2')

/** Escapes the lines that need it, and removes the markers. */
export function escapeLines(markdown: string, markers: Markers): string {
    const escapeWith = (patterns: RegExp[]) => (line: string) => escapeStart(line, patterns)
    const escapeInList = escapeWith(NEXT_LINE_IN_LIST)
    const spell = new Map([
        [markers.firstLine, escapeWith(FIRST_LINE)],
        [markers.firstLineOfItem, escapeWith(FIRST_LINE_OF_ITEM)],
        [markers.nextLine, escapeWith(NEXT_LINE)],
        [markers.nextLineInList, escapeInList],
        [markers.nextLineOfItem, line => indentInItem(escapeInList(line))],
        [markers.heading, escapeLastHashes],
    ])
    const pattern = new RegExp(`([${[...spell.keys()].join('')}])([^\\n]*)`, 'g')
    return spellBreaks(markdown, markers).replace(
        pattern,
        (_match, marker: string, line: string) => spell.get(marker)?.(line) ?? line
    )
}

/**
 * A bullet with no text, directly after a line of text, makes a heading of that line. An empty line between them
 * prevents it. The parser also reads a bullet with only a space after it as text when more lines follow.
 */
export function spellEmptyItems(markdown: string, markers: Markers): string {
    const { emptyLineBefore, noSpaceBefore } = markers
    const separated = new RegExp(`^([> ]*)([^\\n${emptyLineBefore}]*)${emptyLineBefore}`, 'gm')
    return markdown
        .replace(
            separated,
            (_match, prefix: string, item: string) => `${prefix.trimEnd()}\n${prefix}${item}`
        )
        .replace(new RegExp(` *${noSpaceBefore}`, 'g'), '')
}

/** The opening fence of a code block is in the copy. The library writes the closing one after the marker. */
export function lengthenFences(markdown: string, marker: string): string {
    const pattern = new RegExp(`(${marker}+)(\\n[^\\n\`]*\`\`\`)`, 'g')
    return markdown.replace(
        pattern,
        (_match, more: string, fence: string) => fence + '`'.repeat(more.length)
    )
}
