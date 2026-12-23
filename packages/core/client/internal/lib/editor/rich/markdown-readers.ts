/** Corrections of what the parser of `@tiptap/markdown` reads, for the Markdown that `getEditorMarkdown` writes. */
import { Extension, type JSONContent, type MarkdownToken } from '@tiptap/core'
import { Image } from '@tiptap/extension-image'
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

const isBreak = (node: JSONContent | undefined) => node?.type === 'hardBreak'

/**
 * An image is a block, and the library puts it in the paragraph of its cell, where the schema permits none. The line
 * breaks beside it are only the border between the blocks of the cell.
 */
function splitAtImages(paragraph: JSONContent): JSONContent[] {
    const content = paragraph.content ?? []
    if (!content.some(node => node.type === 'image')) return [paragraph]

    const blocks: JSONContent[] = []
    let inline: JSONContent[] = []
    function endParagraph(isBeforeImage: boolean) {
        if (isBeforeImage && isBreak(inline.at(-1))) inline.pop()
        if (inline.length > 0) blocks.push({ ...paragraph, content: inline })
        inline = []
    }
    for (const [index, node] of content.entries()) {
        if (node.type === 'image') {
            endParagraph(true)
            blocks.push(node)
        } else if (!isBreak(node) || content[index - 1]?.type !== 'image') {
            inline.push(node)
        }
    }
    endParagraph(false)
    return blocks
}

const splitCellsAtImages = (node: JSONContent): JSONContent => ({
    ...node,
    content:
        node.type === 'tableCell' || node.type === 'tableHeader'
            ? node.content?.flatMap(splitAtImages)
            : node.content?.map(splitCellsAtImages),
})

export const MarkdownTable = Table.extend({
    parseMarkdown: (token, helpers) => {
        const header: CellToken[] = token.header ?? []
        const rows: CellToken[][] = token.rows ?? []
        const cells = { header: header.map(readCell), rows: rows.map(row => row.map(readCell)) }
        const table = Table.config.parseMarkdown?.({ ...token, ...cells }, helpers) ?? []
        return Array.isArray(table) || 'mark' in table ? table : splitCellsAtImages(table)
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
