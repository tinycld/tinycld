/** Corrections of what the parser of `@tiptap/markdown` reads, for the Markdown that `getEditorMarkdown` writes. */
import {
    CHARACTER_REFERENCE,
    readReference,
} from '@tinycld/core/client/internal/lib/markdown/references'
import { Extension, type MarkdownToken } from '@tiptap/core'
import { CodeBlock } from '@tiptap/extension-code-block'
import { Table } from '@tiptap/extension-table'
import { readCellCode } from './markdown-spelling'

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

const { markdownTokenizer: tableTokenizer } = Table.config

export const MarkdownTable = Table.extend({
    // `marked` finds the start of a table itself. The library also finds one where there is no table, and `marked` then
    // cuts the text at each character.
    markdownTokenizer: tableTokenizer && { ...tableTokenizer, start: () => -1 },
    parseMarkdown: (token, helpers) => {
        const header: CellToken[] = token.header ?? []
        const rows: CellToken[][] = token.rows ?? []
        const cells = { header: header.map(readCell), rows: rows.map(row => row.map(readCell)) }
        return Table.config.parseMarkdown?.({ ...token, ...cells }, helpers) ?? []
    },
    // The library adds empty lines around it, and each load makes a paragraph of them.
    renderMarkdown: (node, helpers, context) =>
        (Table.config.renderMarkdown?.(node, helpers, context) ?? '').trim(),
})

/** The library drops a code block with a space before its fence, and its text with it. */
export const MarkdownCodeBlock = CodeBlock.extend({
    parseMarkdown: ({ text, lang }, helpers) => {
        const content = text ? [helpers.createTextNode(text)] : []
        return helpers.createNode('codeBlock', { language: lang || null }, content)
    },
})

/**
 * The library writes the second of two marks that overlap as HTML. It reads that HTML with its backslashes, and without
 * the marks in it.
 */
export const MarkTags = Extension.create({
    name: 'markdownMarkTags',
    markdownTokenizer: {
        name: 'markdownMarkTags',
        level: 'inline',
        start: source => source.search(/<(?:strong|em)>/),
        tokenize: (source, _tokens, lexer) => {
            const match = /^<(strong|em)>([\s\S]+?)<\/\1>/.exec(source)
            if (!match) return undefined
            const [raw, type, text] = match
            return { type, raw, text, tokens: lexer.inlineTokens(text) }
        },
    },
})

/**
 * Reads the character references with a number, and `&nbsp;`. CommonMark has them, and the library does not know them. They
 * keep the spaces at the start of a line, and a mark beside a letter (`separateMarks`).
 */
export const CharacterReference = Extension.create({
    name: 'markdownCharacterReference',
    markdownTokenizer: {
        name: 'markdownCharacterReference',
        level: 'inline',
        start: source => source.search(CHARACTER_REFERENCE),
        tokenize: (source, tokens) => {
            const match = CHARACTER_REFERENCE.exec(source)
            if (match?.index !== 0) return undefined
            // Alone, it is an empty paragraph of the library.
            if (source === '&nbsp;' && tokens.length === 0) return undefined
            return { type: 'escape', raw: match[0], text: readReference(match[0]) }
        },
    },
})
