// @vitest-environment happy-dom
//
// Tiptap needs a DOM to mount an editor; core's suite defaults to node.
import type { JSONContent } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { getEditorMarkdown } from './editor-markdown'
import {
    bold,
    code,
    doc,
    image,
    link,
    makeEditor,
    mention,
    mentionExtensions,
    paragraph,
    roundTrip,
    tableOf,
    text,
} from './markdown-test-editor'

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
        expectRoundTrip(tableOf(paragraph(link('a|b', 'https://example.com/?q=a|b'))))
    })

    it.each(['https://e.com/\\|b', 'https://e.com/\\\\|b'])('keeps the link address %j', href => {
        expectRoundTrip(tableOf(paragraph(link('l', href))))
    })

    it('keeps a link title with a backslash before a pipe', () => {
        expectRoundTrip(tableOf(paragraph(link('l', 'https://e.com/a', 'a\\|b'))))
    })

    it('keeps an image address and title with a backslash before a pipe', () => {
        const attrs = { src: 'https://e.com/\\|i.png', alt: 'i', title: 'a\\|b' }
        expectRoundTrip(tableOf(image(attrs)))
    })

    it('keeps a mention that has a name', () => {
        const { before, after } = roundTrip(tableOf(paragraph(mention('Ada'))), mentionExtensions)
        expect(after).toEqual(before)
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
