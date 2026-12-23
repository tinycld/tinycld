/**
 * The markdown of an editor, correct also where the serializer of
 * `@tiptap/markdown` loses content:
 *
 * - It puts one backtick on each side of a code text, also when the text holds a
 *   backtick, and it moves a space at an edge of the text out of the span.
 * - It does not escape a pipe in a table cell, so the row gains a column.
 *
 * The string does not say where such a span or such a cell ends, so no repair of
 * the string is safe. The document does say it.
 *
 * An extension cannot write the fence: the library renders a mark around a
 * placeholder, so `renderMarkdown` of a mark never sees the text. So each such
 * part leaves a copy of the document as a placeholder, and its correct spelling
 * replaces the placeholder after the serialization.
 */
import type { Editor, JSONContent } from '@tiptap/core'
import { serializeMentionToken } from './mention-node'

const PRIVATE_USE_FIRST = 0xe000
const PRIVATE_USE_LAST = 0xf8ff

/** The code span of CommonMark for a text. */
function codeSpan(text: string): string {
    const runs = text.match(/`+/g) ?? []
    const fence = '`'.repeat(Math.max(0, ...runs.map(run => run.length)) + 1)
    // A reader removes one space from each side of a span that has a space on
    // both sides and is not all spaces. A backtick at an edge would join the
    // fence; the canonical spelling pads each span that holds one.
    const losesSpaces = text.startsWith(' ') && text.endsWith(' ') && text.trim() !== ''
    const needsPadding = losesSpaces || text.includes('`')
    const padding = needsPadding ? ' ' : ''
    return `${fence}${padding}${text}${padding}${fence}`
}

/**
 * Makes one placeholder for each distinct spelling: a character that the
 * document does not hold, as many times as the spelling is long. The equal
 * length keeps the column widths that the serializer computes for a table.
 */
function createPlaceholders(source: JSONContent) {
    const content = JSON.stringify(source)
    const placeholders = new Map<string, string>()
    let code = PRIVATE_USE_FIRST

    function placeholderFor(spelling: string): string {
        const known = placeholders.get(spelling)
        if (known) return known
        while (code <= PRIVATE_USE_LAST && content.includes(String.fromCharCode(code))) code++
        if (code > PRIVATE_USE_LAST) {
            throw new Error('the document has too many distinct parts to escape')
        }
        const placeholder = String.fromCharCode(code++).repeat(spelling.length)
        placeholders.set(spelling, placeholder)
        return placeholder
    }

    function restore(markdown: string): string {
        let out = markdown
        for (const [spelling, placeholder] of placeholders) {
            out = out.split(placeholder).join(spelling)
        }
        return out
    }

    return { placeholderFor, restore }
}

type PlaceholderFor = (spelling: string) => string

/*
 * A parser ends a table cell at a pipe that has an even number of backslashes
 * before it, and removes one backslash from an odd number. So each spelling here
 * writes an odd number: an even one loses the next cell.
 */

/**
 * For code and for the text of an image, where the parser reads each other
 * backslash as it is. A text with an odd number of backslashes before a pipe has
 * no spelling in GFM: it stays as it is and loses one backslash.
 */
function spellLiteralPipes(value: string): string {
    return value.replace(/(\\*)\|/g, (match, backslashes: string) =>
        backslashes.length % 2 === 1 ? match : `${backslashes}\\|`
    )
}

/**
 * For an address or a title, where the parser also reads two backslashes as
 * one. The serializer does not double them in an attribute.
 */
function spellEscapedPipes(value: string): string {
    return value.replace(/(\\*)\|/g, (_match, backslashes: string) => `${backslashes.repeat(2)}\\|`)
}

/**
 * The serializer doubles the backslashes of a text, so one more before the pipe
 * makes the number odd.
 */
function hidePipes(text: string, placeholderFor: PlaceholderFor): string {
    return text.includes('|') ? text.replaceAll('|', placeholderFor('\\|')) : text
}

/** A pipe in an attribute, such as the address of a link, also ends a cell. */
function hidePipesInAttrs<T extends { attrs?: Record<string, unknown> }>(
    item: T,
    placeholderFor: PlaceholderFor
): T {
    if (!item.attrs) return item
    const attrs = Object.entries(item.attrs).map(([name, value]) => {
        if (typeof value !== 'string' || !value.includes('|')) return [name, value]
        const spell = name === 'alt' ? spellLiteralPipes : spellEscapedPipes
        // The whole value is hidden, so that the serializer changes no part of it.
        return [name, placeholderFor(spell(value))]
    })
    return { ...item, attrs: Object.fromEntries(attrs) }
}

function hideCodeText(
    node: JSONContent,
    placeholderFor: PlaceholderFor,
    isInTable: boolean
): JSONContent {
    const value = node.text ?? ''
    const isWrittenWrongly = /`|^\s|\s$/.test(value) || (isInTable && value.includes('|'))
    if (!isWrittenWrongly) return node
    const spelled = isInTable ? spellLiteralPipes(value) : value
    return {
        ...node,
        text: placeholderFor(codeSpan(spelled)),
        marks: node.marks?.filter(mark => mark.type !== 'code'),
    }
}

/** The wire token of a mention separates the id from the name with a pipe. */
function hideMention(node: JSONContent, placeholderFor: PlaceholderFor): JSONContent {
    const token = serializeMentionToken(String(node.attrs?.userId ?? ''), node.attrs?.name)
    return {
        type: 'text',
        text: placeholderFor(token.replaceAll('|', '\\|')),
        marks: node.marks,
    }
}

function hideNode(
    node: JSONContent,
    placeholderFor: PlaceholderFor,
    isInTable: boolean
): JSONContent {
    const isCode = node.marks?.some(mark => mark.type === 'code')
    if (node.type === 'text' && isCode) return hideCodeText(node, placeholderFor, isInTable)

    const inTable = isInTable || node.type === 'table'
    const content = node.content?.map(child => hideNode(child, placeholderFor, inTable))
    if (!inTable) return content ? { ...node, content } : node

    if (node.type === 'tinycldMention') return hideMention(node, placeholderFor)
    const escaped = hidePipesInAttrs(node, placeholderFor)
    return {
        ...escaped,
        ...(node.text ? { text: hidePipes(node.text, placeholderFor) } : {}),
        ...(node.marks
            ? { marks: node.marks.map(mark => hidePipesInAttrs(mark, placeholderFor)) }
            : {}),
        ...(content ? { content } : {}),
    }
}

/** Use this, not `editor.getMarkdown()`, to store or compare the content. */
export function getEditorMarkdown(editor: Editor): string {
    const source = editor.getJSON()
    const manager = editor.markdown
    if (!manager) throw new Error('the editor has no Markdown extension')
    const { placeholderFor, restore } = createPlaceholders(source)
    return restore(manager.serialize(hideNode(source, placeholderFor, false)))
}
