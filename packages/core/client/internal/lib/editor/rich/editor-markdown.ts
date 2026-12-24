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

import { serializeMentionToken } from '@tinycld/core/shared/internal/lib/mention-token'
import type { Editor, JSONContent } from '@tiptap/core'
import { escapeLines, lengthenFences, spellEmptyItems } from './markdown-lines'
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

type Mark = NonNullable<JSONContent['marks']>[number]

interface Place extends Placeholders {
    isInTable: boolean
    isInList: boolean
    /** In the first block of a list item. */
    isAtItemStart: boolean
    isInBulletList: boolean
    /** The parser reads the first line of a bullet item as a list with letters only if the item has more than it. */
    isOnlyBlock: boolean
    /** Directly after a paragraph with text in the item around it. */
    isAfterText: boolean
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
    /** The token of a mention ends with a bracket, so a parenthesis after it makes a link. */
    isAfterMention: boolean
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
    if (position.isAfterMention) text = text.replace(/^\(/, () => placeholderFor('\\('))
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
    const isOneLineItem = place.isOnlyBlock && !hasNextLine
    const isPlainItem = place.isAtItemStart && (!place.isInBulletList || isOneLineItem)
    const firstOfOther = place.isInList && hasNextLine ? markers.nextLineInList : markers.firstLine
    const firstOfParagraph = isPlainItem ? markers.firstLineOfItem : firstOfOther
    const firstLine = isHeading ? markers.heading : firstOfParagraph

    return nodes.flatMap((node, index) => {
        const isLineStart = index === 0 || nodes[index - 1].type === 'hardBreak'
        const isBeforeLink = hasMark(nodes[index + 1], 'link') && !hasMark(node, 'link')
        const isAfterMention = nodes[index - 1]?.type === 'tinycldMention'
        const isPlainText = node.type === 'text' && !hasMark(node, 'code')
        const position = { isLineStart, isBeforeLink, isAfterMention, hasUnderlineSyntax }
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

const isItem = (node: JSONContent) => node.type === 'listItem' || node.type === 'taskItem'

const isBlank = (paragraph: JSONContent) =>
    withoutLastBreaks(paragraph.content ?? []).every(node => node.text?.trim() === '')

/** An item with no text on its first line gets the markers that `spellEmptyItems` needs. */
function markEmptyItem(item: JSONContent, place: Place): JSONContent {
    const [first, ...blocks] = item.content ?? []
    if (!first || !isBlank(first) || place.isInTable) return item
    // Each parser of the library needs its own spelling: the one of a task and the one of a number with more blocks
    // need the space.
    const isBare = item.type === 'listItem' && (place.isInBulletList || blocks.length === 0)
    const { emptyLineBefore, noSpaceBefore } = place.markers
    const text = (place.isAfterText ? emptyLineBefore : '') + (isBare ? noSpaceBefore : '')
    if (!text) return item
    return { ...item, content: [{ ...first, content: [{ type: 'text', text }] }, ...blocks] }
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
    const isInItem = isItem(node)
    const inside = {
        ...place,
        isInTable: place.isInTable || node.type === 'table',
        isInList: place.isInList || isInItem,
        isInBulletList: isInItem ? place.isInBulletList : node.type === 'bulletList',
        isOnlyBlock: node.content.length === 1,
    }
    const blocks = isInItem ? (markEmptyItem(node, place).content ?? []) : node.content
    const content = blocks.map((child, index) => {
        const before = node.content?.[index - 1]
        // The checkbox of an empty task is also a text to a parser that knows no tasks.
        const hasText =
            before?.type === 'paragraph' && (node.type === 'taskItem' || !isBlank(before))
        const isFirstInList = isItem(child) && index === 0
        return hideNode(child, {
            ...inside,
            isAtItemStart: isInItem && index === 0,
            isAfterText: isInItem ? hasText : isFirstInList && place.isAfterText,
        })
    })
    return { ...hidden, content }
}

/**
 * Use this, not `editor.getMarkdown()`, to store or compare the content.
 *
 * `source` is another document of the same schema, in place of the one of now.
 *
 * It throws if the editor has no Markdown extension. It also throws if no placeholder is free, because the document
 * uses too many private use characters or has too many distinct parts to escape. A caller must then keep the text in
 * the editor and show a message: Markdown with a part missing must not replace the stored text.
 */
export function getEditorMarkdown(editor: Editor, source = editor.getJSON()): string {
    const manager = editor.markdown
    if (!manager) throw new Error('the editor has no Markdown extension')
    const placeholders = createPlaceholders(source)
    const { markers, restore } = placeholders
    const start = {
        isInTable: false,
        isInList: false,
        isAtItemStart: false,
        isInBulletList: false,
        isOnlyBlock: false,
        isAfterText: false,
    }
    const copy = hideNode(source, { ...placeholders, ...start })
    const written = lengthenFences(manager.serialize(copy), markers.longerFence)
    const escaped = escapeLines(written, markers)
    const markdown = restore(spellEmptyItems(escaped, markers))
    // The library writes nothing for a document of spaces, but the markers hide the spaces from it.
    return markdown.trim() === '' ? '' : markdown
}
