/**
 * `marked` makes four spaces of each tab in a list item, also in a code block. So the tabs of a code are another
 * character while it reads.
 */
import type { JSONContent } from '@tiptap/core'

/** With a backtick after them on the line, the backticks are a code in a text. */
const FENCE = /^((?:[\s>]|[-+*]\s|\d+[.)]\s)*)(`{3,}(?=[^`]*$)|~{3,})/

interface HiddenTabs {
    markdown: string
    /** Puts the tabs back in the document. */
    restore: (document: JSONContent) => JSONContent
}

function freeCharacter(text: string): string {
    for (let code = 0xe000; code <= 0xf8ff; code++) {
        const character = String.fromCharCode(code)
        if (!text.includes(character)) return character
    }
    return '\t'
}

export function hideCodeTabs(markdown: string): HiddenTabs {
    if (!markdown.includes('\t')) return { markdown, restore: document => document }

    const hidden = freeCharacter(markdown)
    let fence = ''
    let indent = 0

    function hideIn(line: string): string {
        const [, before = '', marks = ''] = FENCE.exec(line) ?? []
        // A line with less indent ends the list item, and the code in it.
        const isInside = line.trim() === '' || /^(?:\t|[ >]*$)/.test(line.slice(0, indent))
        if (fence === '' || !isInside) {
            fence = marks
            indent = before.length
            return line
        }
        if (marks.startsWith(fence) && line.trimEnd().endsWith(marks)) {
            fence = ''
            return line
        }
        // The tab or the spaces of the list are no part of the code.
        const start = indent > 0 && line.startsWith('\t') ? 1 : indent
        return line.slice(0, start) + line.slice(start).replaceAll('\t', hidden)
    }

    return {
        markdown: markdown.split('\n').map(hideIn).join('\n'),
        restore: document => JSON.parse(JSON.stringify(document).replaceAll(hidden, '\\t')),
    }
}
