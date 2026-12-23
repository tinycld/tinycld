/** Corrections of what the parser of `@tiptap/markdown` reads, for the Markdown that `getEditorMarkdown` writes. */
import { Extension, type MarkdownToken } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
import { ListItem, TaskList } from '@tiptap/extension-list'
import { Table } from '@tiptap/extension-table'
import { readCellCode, readImageText } from './markdown-spelling'

/** The library removes the backslashes of an image text only before a bracket, so this reads the source again. */
function imageText(token: MarkdownToken): string {
    const { raw = '', text = '' } = token
    let end = '!['.length
    for (const character of text.split('')) {
        // The source has a backslash that the text does not have.
        end += raw[end] === character ? 1 : 2
    }
    return readImageText(raw.slice('!['.length, end))
}

export const MarkdownImage = Image.extend({
    parseMarkdown: (token, helpers) =>
        helpers.createNode('image', {
            src: token.href,
            title: token.title,
            alt: imageText(token),
        }),
})

function withCellCode(token: MarkdownToken): MarkdownToken {
    if (token.type === 'codespan') return { ...token, text: readCellCode(token.text ?? '') }
    return token.tokens ? { ...token, tokens: token.tokens.map(withCellCode) } : token
}

interface CellToken {
    tokens: MarkdownToken[]
}

const readCell = <Cell extends CellToken>(cell: Cell): Cell => ({
    ...cell,
    tokens: cell.tokens.map(withCellCode),
})

export const MarkdownTable = Table.extend({
    parseMarkdown: (token, helpers) => {
        const header: CellToken[] = token.header ?? []
        const rows: CellToken[][] = token.rows ?? []
        const cells = { header: header.map(readCell), rows: rows.map(row => row.map(readCell)) }
        return Table.config.parseMarkdown?.({ ...token, ...cells }, helpers) ?? []
    },
})

const isTightText = (token: MarkdownToken) => token.type === 'text' && token.tokens !== undefined

/** The library reads a later line of text in a list item as a text with no paragraph, and an image there as text. */
export const MarkdownListItem = ListItem.extend({
    parseMarkdown: (token, helpers) => {
        const { tokens = [] } = token
        const paragraphs = tokens.map(part =>
            isTightText(part) ? { ...part, type: 'paragraph' } : part
        )
        const isRead = tokens.findLastIndex(isTightText) <= 0
        const item = isRead ? token : { ...token, tokens: paragraphs }
        return ListItem.config.parseMarkdown?.(item, helpers) ?? []
    },
})

const { markdownTokenizer: taskTokenizer } = TaskList.config
const EMPTY_TASK_AT_END = /(?:^|\n)[ \t]*[-+*][ \t]+\[[ xX]\]$/

/** The parser of a list removes the last space of an item. An empty task at that place needs it. */
export const MarkdownTaskList = TaskList.extend({
    markdownTokenizer: taskTokenizer && {
        ...taskTokenizer,
        tokenize: (source, tokens, lexer) =>
            taskTokenizer.tokenize(
                EMPTY_TASK_AT_END.test(source) ? `${source} ` : source,
                tokens,
                lexer
            ),
    },
})

const SPACE_REFERENCE = /&#(9|32);/

/**
 * Reads the character references of a space and of a tab. CommonMark has them, and the library does not know them. They
 * are the one spelling that keeps the spaces at the start of a line.
 */
export const SpaceReference = Extension.create({
    name: 'markdownSpaceReference',
    markdownTokenizer: {
        name: 'markdownSpaceReference',
        level: 'inline',
        start: source => source.search(SPACE_REFERENCE),
        tokenize: source => {
            const match = SPACE_REFERENCE.exec(source)
            if (match?.index !== 0) return undefined
            return { type: 'escape', raw: match[0], text: String.fromCharCode(Number(match[1])) }
        },
    },
})
