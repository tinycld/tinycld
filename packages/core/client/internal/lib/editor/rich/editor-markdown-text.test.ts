// @vitest-environment happy-dom
//
// Tiptap needs a DOM to mount an editor; core's suite defaults to node.
import type { JSONContent } from '@tiptap/core'
import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { getEditorMarkdown } from './editor-markdown'
import {
    bold,
    code,
    codeBlock,
    doc,
    hardBreak,
    heading,
    image,
    link,
    list,
    makeEditor,
    mention,
    mentionExtensions,
    paragraph,
    quote,
    roundTrip,
    tableOf,
    text,
} from './markdown-test-editor'

function expectRoundTrip(source: JSONContent, makeExtensions?: typeof mentionExtensions) {
    const { markdown, before, after, again } = roundTrip(source, makeExtensions)
    expect(after, markdown).toEqual(before)
    expect(again).toBe(markdown)
}

describe('a code block', () => {
    const blocks = [
        '```\na\n```',
        'a\n````md\nb',
        '```',
        '~~~\na\n~~~',
        '\n  a\n\nb',
        '# a\n- b\n| c |',
    ]

    it.each(blocks)('keeps %j', value => {
        expectRoundTrip(doc(codeBlock(value, 'md'), paragraph(text('next'))))
    })

    it.each(blocks)('keeps %j in a list item and in a quote', value => {
        const block = codeBlock(value)
        const items = list('bulletList', paragraph(text('a')), block)
        expectRoundTrip(doc(items, quote(block)))
        expectRoundTrip(doc(quote(items)))
        expectRoundTrip(doc(list('orderedList', paragraph(text('a')), block)))
    })

    it('has the short fence when no line needs a longer one', () => {
        expect(getEditorMarkdown(makeEditor(doc(codeBlock('a `` b', 'go'))))).toBe(
            '```go\na `` b\n```'
        )
    })
})

const BLOCK_SYNTAX = [
    '# x',
    '#',
    '###### x',
    '1. x',
    '1.',
    '12) x',
    '1) x',
    'Dr. Smith',
    'i. x',
    '- x',
    '-',
    '- [ ] x',
    '+ x',
    '* x',
    '> x',
    '---',
    '- - -',
    '--',
    '***',
    '===',
    '=',
    '- | -',
    '| - | - |',
    ':-:',
    '    x',
    '\tx',
    '  # x',
    '```',
    '``` x',
    '~~~',
    '<div>',
    '[a]: /x',
]

describe('a text that looks like block syntax', () => {
    it.each(BLOCK_SYNTAX)('stays a text: %j', value => {
        expectRoundTrip(doc(paragraph(text(value)), paragraph(text('next'))))
    })

    // The server reads the same text with this parser.
    it.each(BLOCK_SYNTAX)('is a text for a CommonMark reader: %j', value => {
        const reader = new MarkdownIt('commonmark').enable(['table', 'strikethrough'])
        const lines = paragraph(text('a | b'), hardBreak, text(value))
        const markdown = getEditorMarkdown(makeEditor(doc(paragraph(text(value)), lines)))
        const page = document.createElement('div')
        page.innerHTML = reader.render(markdown)
        expect([...page.children].map(child => child.tagName)).toEqual(['P', 'P'])
        expect(page.children[0].textContent?.trim()).toBe(value.trim())
        expect(page.children[1].textContent?.replace('\n', '|').trim()).toContain(value.trim())
    })

    it.each(BLOCK_SYNTAX)('stays a text after a line break: %j', value => {
        const lines = paragraph(text('a | b'), hardBreak, text(value), hardBreak, text('c'))
        expectRoundTrip(doc(lines))
        expectRoundTrip(doc(list('bulletList', lines), quote(lines)))
        expectRoundTrip(doc(list('orderedList', lines)))
    })

    it.each(['# x', '1. x', '- x', '---', '==='])('stays a text after a newline: %j', value => {
        expectRoundTrip(doc(paragraph(text(`a\n${value}`))))
    })

    it.each([
        'no # x',
        'a ---',
        '####### x',
        '#tag',
        '##tag',
    ])('keeps the line %j in its list item', value => {
        const lines = paragraph(text('a'), hardBreak, text(value), hardBreak, text('c'))
        const codes = paragraph(text('a'), hardBreak, code('``` `'), hardBreak, text('c'))
        const tags = paragraph(text(value), hardBreak, text('c'))
        expectRoundTrip(doc(list('bulletList', lines, list('bulletList', lines, codes))))
        expectRoundTrip(doc(list('bulletList', tags, tags)))
    })

    it('keeps a hash at the end of a heading', () => {
        expectRoundTrip(doc(heading(text('a #')), heading(text('#')), heading(text('C#'))))
    })

    it('keeps an empty line between two line breaks', () => {
        const lines = paragraph(text('a'), hardBreak, hardBreak, text('b'))
        expectRoundTrip(doc(lines, quote(lines)))
        expectRoundTrip(doc(list('bulletList', lines, lines)))
    })

    it('keeps a space before a line break', () => {
        expectRoundTrip(doc(paragraph(text('a '), hardBreak, text('b'))))
    })

    it('writes no line break at the end of a paragraph, where Markdown has none', () => {
        const source = doc(paragraph(text('a'), hardBreak, hardBreak), paragraph(text('b')))
        expect(getEditorMarkdown(makeEditor(source))).toBe('a\n\nb')
    })

    it('writes nothing for a paragraph of two spaces', () => {
        const source = doc(paragraph(text('a')), paragraph(text('  ')), paragraph(text('b')))
        expect(getEditorMarkdown(makeEditor(source)).split(/\s+/)).toEqual(['a', 'b'])
    })

    it.each([
        '3.5 kg',
        'a - b',
        'C# is',
        '#tag',
        '1.x',
        '-x',
        '+1',
        'C++ is',
        'a = b',
        '== x',
        '===',
        'Hello. x',
        'a: b!',
        '2024 was',
    ])('has no backslash in the plain text %j', value => {
        expect(getEditorMarkdown(makeEditor(doc(paragraph(text(value)))))).toBe(value)
    })

    it('keeps two pairs of plus signs', () => {
        expectRoundTrip(doc(paragraph(text('C++ and D++'))))
        expectRoundTrip(doc(paragraph(text('C++ and '), code('i++'), text(' b'))))
        expectRoundTrip(doc(paragraph(text('C++ and '), link('l', 'https://e.com/c++'))))
        const underlined = { type: 'text', text: 'u', marks: [{ type: 'underline' }] }
        expectRoundTrip(doc(paragraph(text('C++'), underlined, text('+'))))
    })

    it('keeps an exclamation mark before a link', () => {
        expectRoundTrip(doc(paragraph(text('Look!'), link('here'))))
    })
})

describe('a table cell', () => {
    it.each(['a  b', 'a   b  c', '  ', ' a '])('keeps the spaces of the code %j', value => {
        expectRoundTrip(tableOf(paragraph(code(value))))
    })

    it('keeps two spaces in a text', () => {
        expectRoundTrip(tableOf(paragraph(text('a  b'), bold('c  d'))))
    })

    it.each([
        ['a\nb', 'a b'],
        ['a\n\nb', 'a  b'],
        ['a\r\nb|c', 'a b|c'],
    ])('is not cut by the newline of the code %j', (written, read) => {
        const { after } = roundTrip(tableOf(paragraph(code(written))))
        expect(after).toEqual(makeEditor(tableOf(paragraph(code(read)))).getJSON())
    })

    it('is not cut by the newline of an attribute', () => {
        const { after } = roundTrip(tableOf(paragraph(link('l', 'https://e.com/a', 'b\nc'))))
        const read = tableOf(paragraph(link('l', 'https://e.com/a', 'b c')))
        expect(after).toEqual(makeEditor(read).getJSON())
    })

    it.each([
        'a\\|b',
        'a\\\\|b',
        'a\\\\\\|b',
        '\\|',
        '`\\|`',
    ])('keeps each backslash before the pipe of the code %j', value => {
        const boldCode = { ...code(value), marks: [{ type: 'bold' }, { type: 'code' }] }
        expectRoundTrip(tableOf(paragraph(code(value), text(' '), bold('b'))))
        expectRoundTrip(tableOf(paragraph(boldCode)))
    })

    it.each(['a|b', 'a\\|b', 'a\\\\|b'])('keeps the image text %j', alt => {
        expectRoundTrip(tableOf(image({ src: 'https://e.com/i.png', alt, title: alt })))
    })

    const picture = image({ src: 'https://e.com/i.png', alt: 'i' })

    it.each([
        ['alone', [picture]],
        ['after a text', [paragraph(text('a')), picture]],
        ['before a text', [picture, paragraph(text('a'))]],
        ['between two texts', [paragraph(text('a')), picture, paragraph(bold('b'))]],
        ['beside an image', [picture, picture]],
    ])('keeps the place of an image %s', (_name, content) => {
        const source = tableOf(...content)
        expectRoundTrip(source)
        const reloaded = makeEditor(getEditorMarkdown(makeEditor(source)))
        expect(() => reloaded.state.doc.check()).not.toThrow()
    })
})

describe('the attributes of an image and of a link', () => {
    const src = 'https://e.com/i.png'

    it.each([
        'a]b',
        '[a',
        'a\\',
        'a\\]b',
        'a\\*b',
        'a`b',
        '`]`',
        'a](b',
        '*a* _b_',
    ])('keeps the image text %j', alt => {
        expectRoundTrip(doc(image({ src, alt }), paragraph(text('x'))))
    })

    it.each(['a "b" c', '"', 'a\\', 'a\\"b', "it's (a)"])('keeps the title %j', title => {
        expectRoundTrip(doc(image({ src, alt: 'i', title })))
        expectRoundTrip(doc(paragraph(link('l', src, title), text(' x'))))
    })

    it.each([
        'https://e.com/a b',
        'https://e.com/a(b',
        'https://e.com/a)b',
        'https://e.com/a_(b)',
        'https://e.com/a) b(',
        'https://e.com/a\\',
        'https://e.com/a\\_b <c>',
        '<a>',
    ])('keeps the address %j', address => {
        expectRoundTrip(doc(image({ src: address, alt: 'i' })))
        expectRoundTrip(doc(image({ src: address, alt: 'i', title: 't' })))
        expectRoundTrip(doc(paragraph(link('l', address, 't'), text(') x'))))
        expectRoundTrip(tableOf(paragraph(link('l', address))))
    })

    it('does not change an address that Markdown reads as it is', () => {
        const source = '[a](https://e.com/b_(c)?d=e&f=g%20h "t")'
        expect(getEditorMarkdown(makeEditor(source))).toBe(source)
    })
})

describe('a mention', () => {
    it.each([
        'a*b*',
        '_Ada_',
        '`Ada`',
        '~~Ada~~',
        '++Ada++',
        '<b>Ada</b>',
        'a & b &amp; c',
        '[Ada](x)',
        'a\\b\\',
        'a]b|c',
        '100%5D',
        'ada@example.com',
        'https://example.com',
        'www.example.com',
        "Zoë O'Brien-Åse (IT), Jr.",
        'a\nb',
    ])('stays a mention with the name %j', name => {
        const inText = paragraph(text('Hi '), mention(name), text(' *x*'))
        expectRoundTrip(doc(inText, quote(inText)), mentionExtensions)
        expectRoundTrip(tableOf(inText), mentionExtensions)
    })

    it('keeps the characters of a usual name', () => {
        const name = "Zoë O'Brien-Åse (IT), Jr."
        const editor = makeEditor(doc(paragraph(mention(name))), mentionExtensions())
        expect(getEditorMarkdown(editor)).toBe(`[[@u1|${name}]]`)
    })
})

const DIFFICULT = [
    ...BLOCK_SYNTAX,
    'a*b*c _d_ __e__',
    '\\',
    'a\\*b\\',
    '`a` ``b',
    '~~a~~ ~b',
    '[a](b) ![c](d) [e][f]',
    '[[@u1|Ada]]',
    '&amp; &lt; &#32; < >',
    '<br> <!-- a -->',
    'a|b \\| c',
    '++a++',
    'x #',
    'a  b',
]

describe('a difficult text', () => {
    const places: Record<string, (inline: JSONContent) => JSONContent> = {
        paragraph: inline => doc(paragraph(inline), paragraph(text('next'))),
        heading: inline => doc(heading(inline), paragraph(text('next'))),
        'bullet list': inline => doc(list('bulletList', paragraph(inline))),
        'ordered list': inline => doc(list('orderedList', paragraph(inline))),
        'nested list': inline =>
            doc(list('bulletList', paragraph(text('a')), list('bulletList', paragraph(inline)))),
        'second paragraph of a list item': inline =>
            doc(list('bulletList', paragraph(text('a')), paragraph(inline))),
        'task list': inline =>
            doc({
                type: 'taskList',
                content: [
                    { type: 'taskItem', attrs: { checked: true }, content: [paragraph(inline)] },
                ],
            }),
        quote: inline => doc(quote(paragraph(inline), paragraph(text('next')))),
        'table cell': inline => tableOf(paragraph(inline)),
    }
    const cases = Object.keys(places).flatMap(place =>
        DIFFICULT.flatMap(value => [
            { place, value, look: 'plain', inline: text(value) },
            { place, value, look: 'bold', inline: bold(value) },
        ])
    )

    it.each(cases)('stays the same in a $place, $look: $value', ({ place, inline }) => {
        expectRoundTrip(places[place](inline))
    })
})
