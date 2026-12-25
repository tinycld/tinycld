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
const TABLE_RULE = /^[ \t]*(?=[|:-][ \t|:-]*$)(?=.*-)(?=.*[|:])/
const NUMBER = /^ {0,3}\d+(?=[.)](?:\s|$))/
/** Only this number starts a list on a later line of a paragraph. */
const NUMBER_ONE = /^ {0,3}1(?=[.)](?:\s|$))/

const FIRST_LINE = [HEADING_OR_BULLET, DASHES, NUMBER]
const NEXT_LINE = [HEADING_OR_BULLET, DASHES, EQUALS, TABLE_RULE, NUMBER_ONE]
const NEXT_LINE_IN_LIST = [...NEXT_LINE, NUMBER]

/** Each pattern matches the part before the place of the backslash. */
function escapeStart(line: string, patterns: RegExp[]): string {
    for (const pattern of patterns) {
        const match = pattern.exec(line)
        if (match) return `${match[0]}\\${line.slice(match[0].length)}`
    }
    return line
}

/**
 * The library writes a line break as two spaces. A reader removes each space before the break, and a line of spaces ends
 * the paragraph. There the other spelling of a break is correct: a backslash.
 */
function spellBreaks(markdown: string, markers: Markers): string {
    const next = markers.nextLine + markers.nextLineInList
    const lineStart = markers.firstLine + next
    const pattern = new RegExp(`([${lineStart} \\t]) {2}(?=\\n[> ]*[${next}])`, 'g')
    return markdown.replace(pattern, '$1\\')
}

/** A reader removes the hashes at the end of a heading. */
const escapeLastHashes = (line: string) => line.replace(/(^|\s)(#+\s*)$/, '$1\\$2')

/** Escapes the lines that need it, and removes the markers. */
export function escapeLines(markdown: string, markers: Markers): string {
    const spell = new Map([
        [markers.firstLine, (line: string) => escapeStart(line, FIRST_LINE)],
        [markers.nextLine, (line: string) => escapeStart(line, NEXT_LINE)],
        [markers.nextLineInList, (line: string) => escapeStart(line, NEXT_LINE_IN_LIST)],
        [markers.heading, escapeLastHashes],
    ])
    const pattern = new RegExp(`([${[...spell.keys()].join('')}])([^\\n]*)`, 'g')
    return spellBreaks(markdown, markers).replace(
        pattern,
        (_match, marker: string, line: string) => spell.get(marker)?.(line) ?? line
    )
}

/** The opening fence of a code block is in the copy. The library writes the closing one after the marker. */
export function lengthenFences(markdown: string, marker: string): string {
    const pattern = new RegExp(`(${marker}+)(\\n[^\\n\`]*\`\`\`)`, 'g')
    return markdown.replace(
        pattern,
        (_match, more: string, fence: string) => fence + '`'.repeat(more.length)
    )
}
