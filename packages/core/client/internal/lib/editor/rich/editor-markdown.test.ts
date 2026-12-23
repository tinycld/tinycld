// @vitest-environment happy-dom
//
// Tiptap needs a DOM to mount an editor; core's suite defaults to node.
import { Editor, type JSONContent } from '@tiptap/core'
import { afterEach, describe, expect, it } from 'vitest'
import { getEditorMarkdown } from './editor-markdown'
import { buildRichEditorExtensions } from './extensions'

const openEditors: Editor[] = []

afterEach(() => {
    for (const editor of openEditors.splice(0)) editor.destroy()
})

function makeEditor(content: JSONContent | string, extensions = buildRichEditorExtensions()) {
    const editor = new Editor({
        element: document.createElement('div'),
        extensions,
        content,
        ...(typeof content === 'string' ? { contentType: 'markdown' as const } : {}),
    })
    openEditors.push(editor)
    return editor
}

const text = (value: string): JSONContent => ({ type: 'text', text: value })
const code = (value: string): JSONContent => ({
    type: 'text',
    text: value,
    marks: [{ type: 'code' }],
})
const bold = (value: string): JSONContent => ({
    type: 'text',
    text: value,
    marks: [{ type: 'bold' }],
})
const link = (value: string): JSONContent => ({
    type: 'text',
    text: value,
    marks: [{ type: 'link', attrs: { href: 'https://example.com/a' } }],
})
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })

/** A table of two columns with the content in its second row. */
function tableOf(content: JSONContent): JSONContent {
    const cell = (type: string, inner: JSONContent) => ({ type, content: [inner] })
    return doc({
        type: 'table',
        content: [
            {
                type: 'tableRow',
                content: [
                    cell('tableHeader', paragraph(text('h'))),
                    cell('tableHeader', paragraph(text('i'))),
                ],
            },
            {
                type: 'tableRow',
                content: [cell('tableCell', content), cell('tableCell', paragraph(text('z')))],
            },
        ],
    })
}

/** Document -> Markdown -> document. */
function roundTrip(source: JSONContent) {
    const first = makeEditor(source)
    const markdown = getEditorMarkdown(first)
    const second = makeEditor(markdown)
    return { markdown, before: first.getJSON(), after: second.getJSON() }
}

function expectRoundTrip(source: JSONContent) {
    const { before, after } = roundTrip(source)
    expect(after).toEqual(before)
}

describe('markdown of a code text', () => {
    it.each([
        'a`',
        '`a',
        'echo `date`',
        'a ` b ` c',
        'a \\` b',
        'a``b',
        '`',
        '``',
        '```',
        'C:\\',
        ' a ',
        ' a',
        'a ',
        '  ',
        'a  b',
        ' ` ',
        '<br> &amp; *a*',
    ])('keeps the code %j in a sentence', value => {
        expectRoundTrip(doc(paragraph(text('x '), code(value), text(' y'))))
    })

    it.each(['a`', '```', ' a '])('keeps the code %j alone in a paragraph', value => {
        expectRoundTrip(doc(paragraph(code(value))))
    })

    it('keeps two spans when the first ends with a backslash', () => {
        expectRoundTrip(doc(paragraph(code('C:\\'), text(' and '), code('x'))))
    })

    it('keeps two spans after a backslash in the text', () => {
        expectRoundTrip(doc(paragraph(text('\\'), code('a'), text(' and '), code('b'))))
    })

    it('keeps a backtick in the text beside a code', () => {
        expectRoundTrip(doc(paragraph(text('`'), code('a`'), text('`'))))
    })

    it('keeps the spans of two paragraphs apart', () => {
        expectRoundTrip(
            doc(paragraph(text('x `a`` y')), paragraph(text('Next '), code('p ` q'), text(' end')))
        )
    })

    it('keeps a code beside bold text and a link', () => {
        expectRoundTrip(doc(paragraph(bold('b'), code('a`'), link('l'), code('c`'), bold('d'))))
    })

    it('keeps a code in a heading and in a list', () => {
        expectRoundTrip(
            doc(
                { type: 'heading', attrs: { level: 2 }, content: [code('a`')] },
                {
                    type: 'bulletList',
                    content: [{ type: 'listItem', content: [paragraph(code('`b'))] }],
                }
            )
        )
    })

    it.each(['a|b', '|', 'a` | `b'])('keeps the code %j in a table cell', value => {
        expectRoundTrip(tableOf(paragraph(code(value))))
    })

    it('writes thousands of distinct plain code spans', () => {
        const spans = Array.from({ length: 6500 }, (_, i) => [code(`c${i}`), text(' ')]).flat()
        const markdown = getEditorMarkdown(makeEditor(doc(paragraph(...spans, text('.')))))
        expect(markdown).toContain('`c6499`')
    })

    it('keeps a private-use character of the content', () => {
        expectRoundTrip(doc(paragraph(text('\uE000 '), code('a\uE001`'))))
    })

    it('writes the shortest fence that the code permits', () => {
        const { markdown } = roundTrip(doc(paragraph(code('a'), text(' '), code('b`'))))
        expect(markdown).toBe('`a` `` b` ``')
    })

    it('does not change the text of a document without code', () => {
        const source = '## Title\n\n**bold** and [a link](https://example.com)\n\n- one\n- two'
        const editor = makeEditor(source)
        expect(getEditorMarkdown(editor)).toBe(editor.getMarkdown())
        expect(getEditorMarkdown(editor)).toBe(source)
    })
})

describe('markdown of a pipe in a table', () => {
    it.each([
        'a|b',
        '|',
        '||',
        'a \\| b',
        'a \\\\| b',
        '\\|',
        'a\\ |',
    ])('keeps the text %j', value => {
        expectRoundTrip(tableOf(paragraph(text(value))))
    })

    it.each(['a|b', 'a\\|b'])('keeps the bold text %j', value => {
        expectRoundTrip(tableOf(paragraph(text('x '), bold(value), text(' y'))))
    })

    it('keeps a pipe in the text and the address of a link', () => {
        const piped: JSONContent = {
            type: 'text',
            text: 'a|b',
            marks: [{ type: 'link', attrs: { href: 'https://example.com/?q=a|b' } }],
        }
        expectRoundTrip(tableOf(paragraph(piped)))
    })

    it('keeps a mention that has a name', () => {
        const mention = { type: 'tinycldMention', attrs: { userId: 'u1', name: 'Ada' } }
        const triggers = [
            {
                id: 'm',
                char: '@',
                allItems: [],
                insertTemplate: '[[@{id}]] ',
                insertsMentionNode: true,
                onStateChange: () => {},
            },
        ]
        const extensions = buildRichEditorExtensions({ triggers })
        const first = makeEditor(tableOf(paragraph(mention)), extensions)
        // A token becomes a node at a change of the document, not at creation.
        const second = makeEditor('', extensions)
        second.commands.setContent(getEditorMarkdown(first), { contentType: 'markdown' })
        expect(second.getJSON()).toEqual(first.getJSON())
    })

    it('does not change a pipe outside a table', () => {
        expect(getEditorMarkdown(makeEditor('Run a | b now.'))).toBe('Run a | b now.')
    })

    it('does not change the text of a table without a pipe', () => {
        const editor = makeEditor(tableOf(paragraph(text('a\\b'), code('c'))))
        expect(getEditorMarkdown(editor)).toBe(editor.getMarkdown())
    })
})

describe('markdown of other content', () => {
    it('keeps a code block with backticks and pipes', () => {
        const block = { type: 'codeBlock', attrs: { language: 'go' }, content: [text('`a|b`')] }
        expectRoundTrip(doc(block))
    })

    it('keeps modifier glyphs', () => {
        expect(getEditorMarkdown(makeEditor('Press ⌘K then ⇧⌥P.'))).toBe('Press ⌘K then ⇧⌥P.')
    })
})
