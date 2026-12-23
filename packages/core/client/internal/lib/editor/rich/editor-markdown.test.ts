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

function makeEditor(content: JSONContent | string) {
    const editor = new Editor({
        element: document.createElement('div'),
        extensions: buildRichEditorExtensions(),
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
        const cell = (type: string, content: JSONContent) => ({
            type,
            content: [paragraph(content)],
        })
        expectRoundTrip(
            doc({
                type: 'table',
                content: [
                    {
                        type: 'tableRow',
                        content: [cell('tableHeader', text('h')), cell('tableHeader', text('i'))],
                    },
                    {
                        type: 'tableRow',
                        content: [cell('tableCell', code(value)), cell('tableCell', text('z'))],
                    },
                ],
            })
        )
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
