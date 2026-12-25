/** Corrections of what the parser of `@tiptap/markdown` reads, for the Markdown that `getEditorMarkdown` writes. */
import { CHARACTER_REFERENCE, readReference } from '@tinycld/core/shared/lib/markdown-references'
import { Extension, type MarkdownParseHelpers, type MarkdownToken } from '@tiptap/core'
import { CodeBlock } from '@tiptap/extension-code-block'
import { Table } from '@tiptap/extension-table'
import { readCellCode } from './markdown-spelling'

const REFERENCE_AT_START = new RegExp(`^${CHARACTER_REFERENCE.source}`)

/** For a tokenizer at whose start `marked` ends a text itself, so nobody looks for the next one at each step. */
const stopsItself = () => -1

const paragraphOf = (text: string, { createNode, createTextNode }: MarkdownParseHelpers) =>
    createNode('paragraph', {}, [createTextNode(text)])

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
const TABLE_START = /^[^\n]*\n(?=[^\n]*\|)[ \t|:]*-[ \t|:-]*(?:\n|$)/

export const MarkdownTable = Table.extend({
    markdownTokenizer: tableTokenizer && {
        ...tableTokenizer,
        // `marked` finds the start of a table itself. The library also finds one where there is no table, and `marked`
        // then cuts the text at each character.
        start: stopsItself,
        // At each block, the library cuts all the text before the next empty line into lines.
        tokenize: (source, tokens, lexer) =>
            TABLE_START.test(source) ? tableTokenizer.tokenize(source, tokens, lexer) : undefined,
    },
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
        start: stopsItself,
        tokenize: (source, _tokens, lexer) => {
            const type = /^<(strong|em)>/.exec(source)?.[1]
            if (!type) return undefined
            const open = `<${type}>`
            const close = `</${type}>`
            const end = source.indexOf(close, open.length + 1)
            if (end < 0) return undefined
            const text = source.slice(open.length, end)
            const raw = source.slice(0, end + close.length)
            return { type, raw, text, tokens: lexer.inlineTokens(text) }
        },
    },
})

/**
 * Reads the character references. The library knows only four of them, and the next save would write `&copy;` as
 * `&amp;copy;`. The editor writes them for the spaces at the start of a line, and for a mark beside a letter
 * (`separateMarks`).
 */
export const CharacterReference = Extension.create({
    name: 'markdownCharacterReference',
    markdownTokenizer: {
        name: 'markdownCharacterReference',
        level: 'inline',
        start: '&',
        tokenize: (source, tokens) => {
            const raw = REFERENCE_AT_START.exec(source)?.[0]
            if (!raw) return undefined
            // Alone, it is an empty paragraph of the library.
            if (source === '&nbsp;' && tokens.length === 0) return undefined
            const text = readReference(raw)
            return text === raw ? undefined : { type: 'escape', raw, text }
        },
    },
})

/** `[TODO]: fix` is the address of a link, and it shows nothing. With no link to it, it is a text that a user wrote. */
export const UnusedDefinition = Extension.create({
    name: 'markdownUnusedDefinition',
    markdownTokenName: 'def',
    parseMarkdown: (token, helpers) =>
        token.isUsed() ? [] : paragraphOf((token.raw ?? '').trim(), helpers),
})

/** Tags whose content the editor drops, and a comment or an instruction, which has no content. */
const DROPPED = '(?:head|noscript|object|script|style|title)\\b'
const DROPPED_TAG = new RegExp(
    [
        '^(?:<!--[\\s\\S]*?-->',
        '<\\?[\\s\\S]*?\\?>',
        '<!\\[CDATA\\[[\\s\\S]*?\\]\\]>',
        '<![a-z]+\\s[^>]*>',
        `<\\/?${DROPPED}[^>]*>)`,
    ].join('|'),
    'i'
)

/** The same in a block, where the parser of the browser reads the whole HTML in one step. */
const DROPPED_PARTS = new RegExp(
    [
        '<!--[\\s\\S]*?(?:-->|$)',
        '<\\?[\\s\\S]*?(?:\\?>|$)',
        '<!\\[CDATA\\[[\\s\\S]*?(?:\\]\\]>|$)',
        '<![a-z][^>]*>?',
        `<(${DROPPED})[\\s\\S]*?(?:<\\/\\1\\s*>|$)`,
        `<\\/${DROPPED}[^>]*>?`,
    ].join('|'),
    'gi'
)

const asTextOfHtml = (text: string) =>
    text
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replace(/\s*\n\s*/g, '<br>')

/** Shows the HTML that the editor drops, such as `<!-- x -->`, as a text. The other HTML of the block stays. */
export const LiteralHtml = Extension.create({
    name: 'markdownLiteralHtml',
    markdownTokenName: 'html',
    // With no result, the library reads the HTML
    parseMarkdown: ({ raw = '', ...token }, helpers) => {
        const html = raw.trim().replace(DROPPED_PARTS, asTextOfHtml)
        return html === raw.trim()
            ? []
            : helpers.parseChildren([{ ...token, raw: html, text: html }])
    },
    markdownTokenizer: {
        name: 'markdownLiteralHtml',
        level: 'inline',
        start: stopsItself,
        tokenize: source => {
            const raw = source.startsWith('<') && DROPPED_TAG.exec(source)?.[0]
            return raw ? { type: 'escape', raw, text: raw } : undefined
        },
    },
})
