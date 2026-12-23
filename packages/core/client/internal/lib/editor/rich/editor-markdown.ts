/**
 * The Markdown of an editor, correct also where the serializer of
 * `@tiptap/markdown` loses or changes content. For example, it writes a code
 * span with one backtick on each side, also when the text holds a backtick, and
 * it does not escape a text that looks like a heading.
 *
 * The string does not say where such a part starts and ends, so no repair of the
 * string alone is safe. The document does say it.
 *
 * An extension cannot write these parts: the library renders a mark around a
 * placeholder, so `renderMarkdown` of a mark never sees the text. So there is
 * one method for all of them:
 *
 * 1. Copy the document. A part that the library writes wrongly becomes a
 *    placeholder of its correct spelling. A marker shows the start of a line.
 * 2. Let the library serialize the copy.
 * 3. Escape the marked lines, and put the spellings back.
 */
import type { Editor, JSONContent } from '@tiptap/core'
import { escapeLines, lengthenFences } from './markdown-lines'
import { createPlaceholders, type Placeholders } from './markdown-placeholders'
import {
    longestBacktickRun,
    spellAddress,
    spellCode,
    spellCodePipes,
    spellImageText,
    spellPipes,
    spellTitle,
} from './markdown-spelling'
import { serializeMentionToken } from './mention-token'

type Mark = NonNullable<JSONContent['marks']>[number]

interface Place extends Placeholders {
    isInTable: boolean
    isInList: boolean
    /** In the first block of a list item. */
    isAtItemStart: boolean
}

const SPELLINGS: Record<string, Record<string, (value: string) => string>> = {
    link: { href: spellAddress, title: spellTitle },
    image: { src: spellAddress, title: spellTitle, alt: spellImageText },
}

/** The attributes of a link or of an image. */
function hideAttrs<T extends JSONContent | Mark>(item: T, place: Place): T {
    const spellings = SPELLINGS[item.type ?? '']
    if (!spellings || !item.attrs) return item
    const attrs = Object.entries(item.attrs).map(([name, value]) => {
        const spell = spellings[name]
        if (!spell || typeof value !== 'string') return [name, value]
        const spelled = place.isInTable ? spellPipes(spell(value)) : spell(value)
        // In a cell, the library changes each run of spaces.
        const isChanged = spelled !== value || (place.isInTable && /\s/.test(value))
        return [name, isChanged ? place.placeholderFor(spelled) : value]
    })
    return { ...item, attrs: Object.fromEntries(attrs) }
}

const hideMarks = (node: JSONContent, place: Place) =>
    node.marks?.map(mark => hideAttrs(mark, place))

const hasMark = (node: JSONContent | undefined, type: string) =>
    node?.marks?.some(mark => mark.type === type) ?? false

function hideCodeText(node: JSONContent, place: Place): JSONContent {
    const value = node.text ?? ''
    const isWrittenWrongly = /`|^\s|\s$|[\r\n]/.test(value)
    const isWrittenWronglyInCell = place.isInTable && /\||\s{2}|\u00A0/.test(value)
    if (!isWrittenWrongly && !isWrittenWronglyInCell) {
        return { ...node, marks: hideMarks(node, place) }
    }
    const spelled = place.isInTable ? spellCodePipes(value) : value
    return {
        ...node,
        text: place.placeholderFor(spellCode(spelled)),
        marks: hideMarks(node, place)?.filter(mark => mark.type !== 'code'),
    }
}

/** The wire token of a mention separates the id from the name with a pipe. */
function hideMention(node: JSONContent, place: Place): JSONContent {
    const token = serializeMentionToken(String(node.attrs?.userId ?? ''), node.attrs?.name)
    return {
        type: 'text',
        text: place.placeholderFor(spellPipes(token)),
        marks: hideMarks(node, place),
    }
}

interface TextPosition {
    isLineStart: boolean
    isBeforeLink: boolean
    /** The library reads two pairs of plus signs as an underline. */
    hasUnderlineSyntax: boolean
}

/** Four spaces or a tab at the start of a line make a code block. */
const CODE_INDENT = /^ (?=(?: {3}| {0,2}\t).*\S)|^\t(?=.*\S)/
/** A parser removes the spaces after the marker of a list item or of a heading, and at the start of a cell. */
const INDENT = /^ (?=[ \t].*\S)|^\t(?=.*\S)/

function hideText(node: JSONContent, position: TextPosition, indent: RegExp, place: Place) {
    const { placeholderFor } = place
    let text = node.text ?? ''
    if (position.isLineStart) {
        text = text.replace(indent, space => placeholderFor(space === '\t' ? '&#9;' : '&#32;'))
    }
    if (position.isBeforeLink) text = text.replace(/!$/, () => placeholderFor('\\!'))
    if (position.hasUnderlineSyntax) {
        text = text.replace(/\+{2,}|^\+|\+$/g, run => placeholderFor('\\+').repeat(run.length))
    }
    if (place.isInTable) {
        // The serializer doubles the backslashes of a text, so one more before
        // the pipe makes the number odd.
        text = text
            .replace(/\|/g, () => placeholderFor('\\|'))
            .replace(/[ \t\u00A0]{2,}|\u00A0/g, spaces => placeholderFor(spaces))
    }
    return { ...node, text, marks: hideMarks(node, place) }
}

/** Markdown has no line break at the end of a paragraph: a reader shows its spelling as text or as an empty line. */
function withoutLastBreaks(nodes: JSONContent[]): JSONContent[] {
    const lastBreak = nodes.findLastIndex(node => node.type === 'hardBreak')
    const isLast =
        lastBreak >= 0 && nodes.slice(lastBreak + 1).every(node => node.text?.trim() === '')
    return isLast ? withoutLastBreaks(nodes.slice(0, lastBreak)) : nodes
}

/** The content of a paragraph or of a heading. */
function hideInline(parent: JSONContent, place: Place): JSONContent[] {
    const { markers } = place
    const nodes = withoutLastBreaks(parent.content ?? [])
    const isHeading = parent.type === 'heading'
    // The second pair can also be in a code or in an address: the library looks for it in the whole text.
    const hasUnderlineSyntax =
        /\+\+[\s\S]+\+\+/.test(JSON.stringify(nodes)) ||
        nodes.some(node => hasMark(node, 'underline'))
    const isTrimmed = place.isInTable || place.isInList || isHeading
    const nextLineInList = place.isAtItemStart ? markers.nextLineOfItem : markers.nextLineInList
    const nextLine = place.isInList ? nextLineInList : markers.nextLine
    const hasNextLine = nodes.some(node => node.type === 'hardBreak' || node.text?.includes('\n'))
    const firstOfParagraph =
        place.isInList && hasNextLine ? markers.nextLineInList : markers.firstLine
    const firstLine = isHeading ? markers.heading : firstOfParagraph

    return nodes.flatMap((node, index) => {
        const isLineStart = index === 0 || nodes[index - 1].type === 'hardBreak'
        const isBeforeLink = hasMark(nodes[index + 1], 'link') && !hasMark(node, 'link')
        const isPlainText = node.type === 'text' && !hasMark(node, 'code')
        const position = { isLineStart, isBeforeLink, hasUnderlineSyntax }
        // The serializer moves the spaces at the edge of a marked text out of its marks.
        const indent = isTrimmed || node.marks?.length ? INDENT : CODE_INDENT
        const hidden = isPlainText ? hideText(node, position, indent, place) : hideNode(node, place)
        // A cell holds no blocks, and a marker would change the width of its column.
        if (place.isInTable) return [hidden]
        const text = hidden.text?.replaceAll('\n', `\n${nextLine}`)
        const line = text === undefined ? hidden : { ...hidden, text }
        if (!isLineStart) return [line]
        return [{ type: 'text', text: index === 0 ? firstLine : nextLine }, line]
    })
}

/** The fence of a code block is longer than each run of backticks in it. */
function hideCodeBlock(node: JSONContent, place: Place): JSONContent {
    const text = node.content?.map(child => child.text ?? '').join('') ?? ''
    const missing = longestBacktickRun(text) + 1 - '```'.length
    if (missing <= 0) return node
    // The language comes directly after the opening fence.
    const language = '`'.repeat(missing) + (node.attrs?.language ?? '')
    const marked = text + place.markers.longerFence.repeat(missing)
    return {
        ...node,
        attrs: { ...node.attrs, language },
        content: [{ type: 'text', text: marked }],
    }
}

function hideNode(node: JSONContent, place: Place): JSONContent {
    if (hasMark(node, 'code')) return hideCodeText(node, place)
    if (node.type === 'tinycldMention' && place.isInTable) return hideMention(node, place)
    if (node.type === 'codeBlock' && !place.isInTable) return hideCodeBlock(node, place)

    const hidden = { ...hideAttrs(node, place), marks: hideMarks(node, place) }
    if (!node.content) return hidden
    if (node.type === 'paragraph' || node.type === 'heading') {
        return { ...hidden, content: hideInline(node, place) }
    }
    const isItem = node.type === 'listItem' || node.type === 'taskItem'
    const inside = {
        ...place,
        isInTable: place.isInTable || node.type === 'table',
        isInList: place.isInList || isItem,
    }
    const content = node.content.map((child, index) =>
        hideNode(child, { ...inside, isAtItemStart: isItem && index === 0 })
    )
    return { ...hidden, content }
}

/** Use this, not `editor.getMarkdown()`, to store or compare the content. */
export function getEditorMarkdown(editor: Editor): string {
    const source = editor.getJSON()
    const manager = editor.markdown
    if (!manager) throw new Error('the editor has no Markdown extension')
    const placeholders = createPlaceholders(source)
    const { markers, restore } = placeholders
    const start = { isInTable: false, isInList: false, isAtItemStart: false }
    const copy = hideNode(source, { ...placeholders, ...start })
    const written = lengthenFences(manager.serialize(copy), markers.longerFence)
    const markdown = restore(escapeLines(written, markers))
    // The library writes nothing for a document of spaces, but the markers hide the spaces from it.
    return markdown.trim() === '' ? '' : markdown
}
