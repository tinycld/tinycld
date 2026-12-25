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
 * 2. Let the library serialize the copy. `markdown-lists.ts` writes the lists.
 * 3. Escape the marked lines, correct the marks beside a letter, and put the
 *    spellings back.
 */

import { serializeMentionToken } from '@tinycld/core/shared/internal/lib/mention-token'
import type { Editor, JSONContent } from '@tiptap/core'
import { escapeLines, lengthenFences } from './markdown-lines'
import { movePunctuation, separateMarks, withMarkEnds } from './markdown-marks'
import { createPlaceholders, type Placeholders } from './markdown-placeholders'
import {
    longestBacktickRun,
    spellAddress,
    spellCode,
    spellCodePipes,
    spellImageText,
    spellLinkedImageText,
    spellPipes,
    spellTitle,
} from './markdown-spelling'
import { unreadableMarkdown } from './unreadable-text'

type Mark = NonNullable<JSONContent['marks']>[number]

interface Place extends Placeholders {
    isInTable: boolean
    isInList: boolean
    /** Directly after a list. A line with a space at its start is then a part of the last item. */
    isAfterList: boolean
}

const SPELLINGS: Record<string, Record<string, (value: string) => string>> = {
    link: { href: spellAddress, title: spellTitle },
    image: { src: spellAddress, title: spellTitle, alt: spellImageText },
}

/** `separateMarks` must not see these characters of a code or of an address. */
const HAS_MARK_CHARACTER = /[*~\\]/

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
        const isHidden = isChanged || HAS_MARK_CHARACTER.test(value)
        return [name, isHidden ? place.placeholderFor(spelled) : value]
    })
    return { ...item, attrs: Object.fromEntries(attrs) }
}

const hideMarks = (node: JSONContent, place: Place) =>
    node.marks?.map(mark => hideAttrs(mark, place))

const hasMark = (node: JSONContent | undefined, type: string) =>
    node?.marks?.some(mark => mark.type === type) ?? false

function hideCodeText(node: JSONContent, place: Place): JSONContent {
    const value = node.text ?? ''
    const isWrittenWrongly = /`|^\s|\s$|[\r\n]/.test(value) || HAS_MARK_CHARACTER.test(value)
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

/**
 * A mention becomes a text, because the library writes no mark for a node that is no text. The wire token separates the
 * id from the name with a pipe.
 */
function hideMention(node: JSONContent, place: Place): JSONContent {
    const token = serializeMentionToken(String(node.attrs?.userId ?? ''), node.attrs?.name)
    return {
        type: 'text',
        text: place.placeholderFor(place.isInTable ? spellPipes(token) : token),
        // The parser finds no link around the two brackets of a token.
        marks: hideMarks(node, place)?.filter(mark => mark.type !== 'link'),
    }
}

/** The library writes no mark for an image. So an image with marks becomes a text, as a mention does. */
function hideMarkedImage(node: JSONContent, marks: Mark[], place: Place): JSONContent {
    const { src, alt, title } = node.attrs ?? {}
    const name = title ? ` "${spellTitle(title)}"` : ''
    const spellText = hasMark({ marks }, 'link') ? spellLinkedImageText : spellImageText
    const spelled = `![${spellText(alt ?? '')}](${spellAddress(src ?? '')}${name})`
    return {
        type: 'text',
        text: place.placeholderFor(place.isInTable ? spellPipes(spelled) : spelled),
        marks: hideMarks({ marks }, place),
    }
}

interface TextPosition {
    isLineStart: boolean
    isBeforeBreak: boolean
    isLineEnd: boolean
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
/** Here, a space that does not break is content. */
const EACH_INDENT = /^[ \t](?=.*[^ \t\n])/

function hideText(node: JSONContent, position: TextPosition, indent: RegExp, place: Place) {
    const { placeholderFor } = place
    let text = node.text ?? ''
    if (position.isLineStart) {
        // A text of spaces is an indent too, when a mention or a bold text comes after it
        const next = position.isLineEnd ? '' : '.'
        text = (text + next)
            .replace(indent, space => placeholderFor(space === '\t' ? '&#9;' : '&#32;'))
            .slice(0, next ? -1 : undefined)
    }
    if (position.isAfterMention) text = text.replace(/^\(/, () => placeholderFor('\\('))
    // The parser removes the backslashes of these brackets in a link, and then finds a second link.
    if (hasMark(node, 'link')) text = text.replace(/\](?=\()/g, () => placeholderFor('&#93;'))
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
        // The library removes a space before `<br>`. In a mark, that is correct.
        if (position.isBeforeBreak && !node.marks?.length) {
            text = text.replace(/ $/, space => placeholderFor(space))
        }
    } else {
        // The parser removes this space at the edge of a line of a list.
        const hidden = () => placeholderFor('&nbsp;')
        if (position.isLineStart) text = text.replace(/^\u00A0/, hidden)
        if (position.isLineEnd) text = text.replace(/\u00A0$/, hidden)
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
    const { markers, placeholderFor } = place
    const nodes = movePunctuation(withoutLastBreaks(parent.content ?? []))
    const isHeading = parent.type === 'heading'
    // The second pair can also be in a code or in an address: the library looks for it in the whole text.
    const hasUnderlineSyntax =
        /\+\+[\s\S]+\+\+/.test(JSON.stringify(nodes)) ||
        nodes.some(node => hasMark(node, 'underline'))
    const isTrimmed = place.isInTable || place.isInList || isHeading
    const firstLine = isHeading ? markers.heading : markers.firstLine
    const nextLine = place.isInList ? markers.nextLineInList : markers.nextLine

    const hiddenNodes = nodes.flatMap((node, index) => {
        // A heading is one line.
        if (isHeading && node.type === 'hardBreak') {
            return [{ type: 'text', text: placeholderFor('<br>') }]
        }
        const isLineStart = index === 0 || nodes[index - 1].type === 'hardBreak'
        const isBeforeBreak = nodes[index + 1]?.type === 'hardBreak'
        const isBeforeLink = hasMark(nodes[index + 1], 'link') && !hasMark(node, 'link')
        const isAfterMention = nodes[index - 1]?.type === 'tinycldMention'
        const isPlainText = node.type === 'text' && !hasMark(node, 'code')
        const position = {
            isLineStart,
            isBeforeBreak,
            isLineEnd: isBeforeBreak || index === nodes.length - 1,
            isBeforeLink,
            isAfterMention,
            hasUnderlineSyntax,
        }
        // The serializer moves the spaces at the edge of a marked text out of its marks.
        const usualIndent = isTrimmed || node.marks?.length ? INDENT : CODE_INDENT
        const indent = place.isAfterList && index === 0 ? EACH_INDENT : usualIndent
        const hidden = isPlainText ? hideText(node, position, indent, place) : hideNode(node, place)
        // A cell holds no blocks, and a marker would change the width of its column.
        if (place.isInTable) return [hidden]
        const newline = isHeading ? ' ' : `\n${nextLine}`
        // An empty line in a text would end the paragraph
        const text = hidden.text?.replace(/\n(?:[ \t]*\n)*/g, newline)
        const line = text === undefined ? hidden : { ...hidden, text }
        if (index === 0) return [{ type: 'text', text: firstLine }, line]
        return isLineStart && !isHeading ? [{ type: 'text', text: nextLine }, line] : [line]
    })
    return withMarkEnds(hiddenNodes)
}

/** The fence of a code block is longer than each run of backticks in it. */
function hideCodeBlock(node: JSONContent, { markers, placeholderFor }: Place): JSONContent {
    const code = node.content?.map(child => child.text ?? '').join('') ?? ''
    if (code === '') return node
    const text = code.replace(/[*~\\]+/g, run => placeholderFor(run))
    const missing = Math.max(0, longestBacktickRun(code) + 1 - '```'.length)
    // The language comes directly after the opening fence.
    const language = '`'.repeat(missing) + (node.attrs?.language ?? '')
    return {
        ...node,
        attrs: { ...node.attrs, language },
        content: [{ type: 'text', text: text + markers.longerFence.repeat(missing) }],
    }
}

const isBlank = (paragraph: JSONContent) =>
    withoutLastBreaks(paragraph.content ?? []).every(node => node.text?.trim() === '')

const isBlankParagraph = (node?: JSONContent) => node?.type === 'paragraph' && isBlank(node)

const lineOf = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })

const LISTS = ['bulletList', 'orderedList', 'taskList']

const hideBlock = (block: JSONContent, before: JSONContent | undefined, place: Place) =>
    hideNode(block, { ...place, isAfterList: LISTS.includes(before?.type ?? '') })

/**
 * The blocks of an item. It cannot start with an empty line and a paragraph, and an empty line at its end is not a part
 * of it. The reader of the library knows `&nbsp;` as an empty paragraph.
 */
function hideItemBlocks({ type, content = [] }: JSONContent, place: Place): JSONContent[] {
    const [first, next] = content
    const isImageFirst = isBlankParagraph(first) && next?.type === 'image'
    const blocks = isImageFirst ? content.slice(1) : content
    return blocks.map((block, index) => {
        if (!isBlankParagraph(block)) return hideBlock(block, blocks[index - 1], place)
        const isLeftOut = index === 0 && (type === 'taskItem' || next?.type !== 'paragraph')
        if (isLeftOut) return lineOf()
        return lineOf({ type: 'text', text: place.placeholderFor('&nbsp;') })
    })
}

/** For each block: it comes after a list of its kind, which has not this marker. */
function findAlternates(blocks: JSONContent[]): boolean[] {
    let last: { type?: string; isAlternate: boolean } = { isAlternate: false }
    return blocks.map(({ type, ...block }) => {
        // An empty paragraph is only an empty line, and does not end a list.
        if (isBlankParagraph({ type, ...block })) return false
        last = { type, isAlternate: last.type === type && !last.isAlternate }
        return last.isAlternate
    })
}

function hideBlocks(node: JSONContent, place: Place): JSONContent[] {
    const isItem = node.type === 'listItem' || node.type === 'taskItem'
    const inside = {
        ...place,
        isInTable: place.isInTable || node.type === 'table',
        isInList: place.isInList || isItem,
    }
    const content = node.content ?? []
    const isAlternate = findAlternates(content)
    const blocks = content.map((block, index) =>
        isAlternate[index] ? { ...block, attrs: { ...block.attrs, isAlternate: true } } : block
    )
    if (isItem && !inside.isInTable) return hideItemBlocks({ ...node, content: blocks }, inside)
    return blocks.map((block, index) => hideBlock(block, blocks[index - 1], inside))
}

function hideNode(node: JSONContent, place: Place): JSONContent {
    if (hasMark(node, 'code')) return hideCodeText(node, place)
    if (node.type === 'tinycldMention') return hideMention(node, place)
    if (node.type === 'codeBlock' && !place.isInTable) return hideCodeBlock(node, place)
    if (node.type === 'image') {
        const marksOfBlock: Mark[] | null = node.attrs?.marks ?? null
        if (marksOfBlock) return lineOf(hideMarkedImage(node, marksOfBlock, place))
        if (node.marks?.length) return hideMarkedImage(node, node.marks, place)
    }

    const hidden = { ...hideAttrs(node, place), marks: hideMarks(node, place) }
    if (node.type === 'heading' && !node.content?.length) {
        // The library writes nothing for it.
        return lineOf({ type: 'text', text: place.placeholderFor('#'.repeat(node.attrs?.level)) })
    }
    if (!node.content) return hidden
    if (node.type === 'paragraph' || node.type === 'heading') {
        return { ...hidden, content: hideInline(node, place) }
    }
    return { ...hidden, content: hideBlocks(node, place) }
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
    const unreadable = unreadableMarkdown(source)
    if (unreadable !== null) return unreadable
    const placeholders = createPlaceholders(source)
    const { markers, restore } = placeholders
    const start = { isInTable: false, isInList: false, isAfterList: false }
    const copy = hideNode(source, { ...placeholders, ...start })
    const written = lengthenFences(manager.serialize(copy), markers.longerFence)
    const markdown = restore(escapeLines(separateMarks(written), markers))
    // The library writes nothing for a document of spaces, but the markers hide the spaces from it.
    return markdown.trim() === '' ? '' : markdown
}
