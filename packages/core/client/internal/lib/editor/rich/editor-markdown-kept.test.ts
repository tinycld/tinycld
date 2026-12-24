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
    taskList,
    text,
} from './markdown-test-editor'

const rule: JSONContent = { type: 'horizontalRule' }
const empty: JSONContent = { type: 'paragraph' }
const a = paragraph(text('a'))
const b = paragraph(text('b'))
const italic = (value: string) => ({ ...text(value), marks: [{ type: 'italic' }] })
const strike = (value: string) => ({ ...text(value), marks: [{ type: 'strike' }] })

const LISTS: Record<string, (...content: JSONContent[]) => JSONContent> = {
    bullet: (...content) => list('bulletList', ...content),
    ordered: (...content) => list('orderedList', ...content),
    task: taskList,
}
const kinds = Object.keys(LISTS)

function expectRoundTrip(source: JSONContent) {
    const { markdown, before, after, again } = roundTrip(source, mentionExtensions)
    expect(after, markdown).toEqual(before)
    expect(again).toBe(markdown)
    return markdown
}

/** Loads the Markdown and writes it. The text must be the same. */
function expectSame(markdown: string) {
    const editor = makeEditor(markdown, mentionExtensions())
    editor.state.doc.check()
    expect(getEditorMarkdown(editor)).toBe(markdown)
    return editor.getJSON() as JSONContent
}

/** The HTML that another reader of CommonMark makes. */
const htmlOf = (markdown: string) =>
    new MarkdownIt('commonmark').enable(['table', 'strikethrough']).render(markdown)

describe('the blocks of a list item', () => {
    const table = tableOf(a).content?.[0] ?? {}
    const picture = image({ src: '/i', alt: 'i' })
    const blocks: Record<string, JSONContent> = {
        rule,
        heading: heading(text('h')),
        code: codeBlock('1. x\n\n- y\n# z\n  1. w\n> v'),
        quote: quote(a, b),
        table,
        image: picture,
        paragraph: b,
        'ordered list from 5': { ...LISTS.ordered(b), attrs: { start: 5 } },
        'bullet list': LISTS.bullet(b),
        'task list': LISTS.task(b),
    }
    const cases = kinds.flatMap(kind => Object.keys(blocks).map(block => ({ kind, block })))

    it.each(cases)('keeps a $block in a $kind list', ({ kind, block }) => {
        const item = LISTS[kind]
        for (const first of [a, empty]) {
            for (const content of [
                [first, blocks[block]],
                [first, blocks[block], b],
                [first, blocks[block], blocks[block]],
                [first, item(first, blocks[block]), b],
            ]) {
                expectRoundTrip(doc(item(...content), b))
                expectRoundTrip(doc(quote(item(...content))))
            }
        }
    })

    it('is a rule for another reader, and no heading', () => {
        const html = htmlOf(expectRoundTrip(doc(LISTS.bullet(a, rule))))
        expect(html).toContain('<hr')
        expect(html).not.toContain('<h2')
    })

    it.each(kinds)('is inside the item for another reader, in a %s list', kind => {
        const html = htmlOf(expectRoundTrip(doc(LISTS[kind](a, codeBlock('1. x'), b))))
        expect(html.match(/<li>/g)).toHaveLength(1)
        expect(html.trimEnd()).toMatch(/<\/[ou]l>$/)
    })

    it('keeps a paragraph after an ordered list in the outer item', () => {
        const markdown = expectRoundTrip(doc(LISTS.ordered(a, LISTS.ordered(b), a)))
        expect(markdown).toBe('1. a\n   1. b\n\n   a')
    })

    it('has the indent of a long number', () => {
        const source = { ...LISTS.ordered(a, codeBlock('x'), b), attrs: { start: 100 } }
        expect(expectRoundTrip(doc(source))).toBe('100. a\n     ```\n     x\n     ```\n\n     b')
    })

    it('keeps a tab in a code block', () => {
        const block = codeBlock('all:\n\tgo\tbuild\n\t\tx')
        for (const kind of kinds) expectRoundTrip(doc(LISTS[kind](a, block, LISTS[kind](a, block))))
    })

    it.each([
        '- a\n\n  ---',
        '- | h   |\n  | --- |\n  | x   |',
        '- ![i](/i)',
        '- ```\n  1. x\n  ```',
        '- # h',
        '1. a\n   - b\n\n   c\n2. d',
        '- [ ] a\n  - [x] b\n\n  c\n- [ ] d',
        '0. a\n1. b',
    ])('gives the same text for %j', markdown => {
        expectSame(markdown)
    })

    it('keeps a box in an ordered list as text', () => {
        const loaded = makeEditor('1. [ ] a\n2. [x] b')
        expect(loaded.getText()).toContain('[ ] a')
        expect(loaded.getText()).toContain('[x] b')
        expectRoundTrip(loaded.getJSON())
    })
})

describe('a line break', () => {
    const lines = paragraph(text('a'), hardBreak, text('- b'), hardBreak, bold('c'))

    it.each(kinds)('stays in the item of a %s list', kind => {
        const item = LISTS[kind]
        expectRoundTrip(doc(item(lines), item(lines, item(lines), lines)))
        const html = htmlOf(getEditorMarkdown(makeEditor(doc(item(lines)))))
        expect(html.match(/<br/g)).toHaveLength(2)
        expect(html.match(/<li>/g)).toHaveLength(1)
    })

    it('stays in a heading', () => {
        const line = heading(text('a'), hardBreak, text('# b'), hardBreak, bold('c'), text(' #'))
        expectRoundTrip(doc(line, b))
        expectRoundTrip(doc(quote(line), LISTS.bullet(a, line)))
        expect(expectRoundTrip(doc(heading(text('a'), hardBreak, text('b'))))).toBe('## a<br>b')
    })

    it('keeps a space before it in a cell', () => {
        expectRoundTrip(tableOf(paragraph(text('a '), hardBreak, text('b'))))
    })
})

describe('a mark beside a letter', () => {
    const looks: Record<string, (value: string) => JSONContent> = { bold, italic, strike }
    const cases = Object.keys(looks).flatMap(look =>
        ['Note:', '(a)', '"a"', 'a_', '*', 'é!', '€5', 'a'].map(value => ({ look, value }))
    )

    it.each(cases)('stays $look: $value', ({ look, value }) => {
        const marked = looks[look](value)
        for (const line of [
            [marked, text('text')],
            [text('text'), marked],
            [text('text'), marked, text('text')],
            [text('😀'), marked, text('😀')],
            [text('text'), marked, link('l'), marked, text('text')],
        ]) {
            const markdown = expectRoundTrip(doc(paragraph(...line), heading(...line)))
            expectRoundTrip(tableOf(paragraph(...line)))
            const page = document.createElement('div')
            page.innerHTML = htmlOf(markdown)
            expect(page.textContent).not.toMatch(/\*\*|~~/)
            expect(page.querySelector('p')?.textContent).toBe(line.map(node => node.text).join(''))
        }
    })

    it('keeps a bold code, mention and link beside a letter', () => {
        const strong = { type: 'bold' }
        for (const node of [code('x'), code('*'), mention('Ada'), link('l')]) {
            const marks = [...(node.marks ?? []), strong]
            const marked = { ...node, marks }
            expectRoundTrip(doc(paragraph(text('a'), marked, text('b'))))
            expectRoundTrip(doc(paragraph(bold('a '), marked, text('b'))))
        }
    })

    it('keeps two marks that overlap', () => {
        const both = { ...text('b_*'), marks: [{ type: 'bold' }, { type: 'italic' }] }
        expectRoundTrip(doc(paragraph(bold('a '), both, italic('c_*'))))
        expectRoundTrip(doc(paragraph(bold('a:'), italic('b'))))
        expectRoundTrip(doc(paragraph(italic('a'), bold('(b)'))))
    })

    it('nests a link and a longer mark that start at the same text', () => {
        const linked = link('x', '/x').marks ?? []
        const both = (value: string) => ({ ...bold(value), marks: [...linked, { type: 'bold' }] })
        const slanted = { ...both('a'), marks: [...both('a').marks, { type: 'italic' }] }
        const source = doc(paragraph(slanted, both(' b'), bold(' c')))
        expect(expectRoundTrip(source)).toBe('**[*a* b](/x) c**')
    })

    it.each([
        '`` `a` `` **and** `` `b` ``',
        '`` `a` ``~~(x)~~`` `b` ``',
        '`C:\\`**(x)**`y`',
        '**\\\\**`a`',
    ])('stays between two codes: %s', markdown => {
        expect(JSON.stringify(expectSame(markdown))).toMatch(/"bold"|"strike"/)
    })

    it('has no reference when Markdown needs none', () => {
        const source = doc(paragraph(text('a '), bold('Note:'), text(' b'), bold('c'), text('d')))
        expect(expectRoundTrip(source)).toBe('a **Note:** b**c**d')
    })
})

describe('a mark on a mention', () => {
    it.each([
        '**[[@u1|Ada]]**',
        '*[[@u1|Ada]]*',
        '~~[[@u1|Ada]]~~',
        '**Hi [[@u1|Ada]] you**',
        '- [ ] **[[@u1|Ada]]**',
    ])('stays: %s', markdown => {
        expect(JSON.stringify(expectSame(markdown))).toContain('tinycldMention')
    })

    // The parser reads no link with a token in its text, and the next save would show the brackets.
    it('is no link', () => {
        const linked = { ...mention('Ada'), marks: link('x', '/x').marks }
        const source = doc(paragraph(link('see ', '/x'), linked))
        const { markdown, again } = roundTrip(source, mentionExtensions)
        expect(markdown).toBe('[see](/x) [[@u1|Ada]]')
        expect(again).toBe(markdown)
    })
})

describe('an empty task', () => {
    it.each([
        '- [ ]',
        '- [x]',
        '- [ ] a\n  - [ ]',
        '- [ ] a\n  - [x]\n  - [ ] b',
        '- [ ]\n- [ ] a',
        '> - [ ]',
    ])('stays a task: %j', markdown => {
        const loaded = expectSame(markdown)
        const boxes = markdown.match(/\[[ x]\]/g)?.length
        expect(JSON.stringify(loaded).match(/"taskItem"/g)).toHaveLength(boxes ?? 0)
    })
})

describe('Markdown that threw', () => {
    it.each([
        '> 1. \nb',
        '1.',
        '1. \n2. ',
        '- [ ] ',
        '- [ ] a\n  b\n  c',
        '- [ ]\n  b',
        '- [ ] a\n  <div>x</div>',
        '- <div>x</div>',
        '1. <b>x',
        '-\n\n  a',
    ])('loads and keeps its words: %j', markdown => {
        const editor = makeEditor(markdown, mentionExtensions())
        editor.state.doc.check()
        for (const word of markdown.match(/\b[abcx]\b(?!>)/g) ?? []) {
            expect(editor.getText()).toContain(word)
        }
        expectRoundTrip(editor.getJSON())
    })
})

describe('an image with a mark around it', () => {
    it.each([
        '[![i](/i)](/c)',
        '[![i](/i "t")](/c "u")',
        '**![i](/i)**',
        '- [![i](/i)](/c)',
        '> [![i](/i)](/c)',
        '| h |\n| --- |\n| [![i](/i)](/c) |',
    ])('keeps it: %s', markdown => {
        const editor = makeEditor(markdown)
        editor.state.doc.check()
        const line = markdown.split('\n').at(-1) ?? ''
        expect(getEditorMarkdown(editor)).toContain(line.replace(/^\| | \|$/g, ''))
        expectRoundTrip(editor.getJSON())
    })

    it('keeps the link of an image between two texts', () => {
        const editor = makeEditor('[a ![i](/i) b](/c)')
        expect(getEditorMarkdown(editor)).toBe('[a](/c)\n\n[![i](/i)](/c)\n\n[b](/c)')
    })

    it('keeps it in the HTML of a copy', () => {
        const html = makeEditor('[![i](/i)](/c)').getHTML()
        const pasted = makeEditor('')
        pasted.commands.setContent(html)
        expect(getEditorMarkdown(pasted)).toBe('[![i](/i)](/c)')
    })
})

describe('the form of a block', () => {
    it('keeps two lists apart', () => {
        const items = [LISTS.bullet(a), LISTS.bullet(b), LISTS.bullet(a)]
        const numbers = [LISTS.ordered(a), LISTS.ordered(b), LISTS.ordered(a)]
        const tasks = [LISTS.task(a), LISTS.task(b), LISTS.bullet(a), LISTS.task(b)]
        for (const lists of [items, numbers, tasks]) {
            expectRoundTrip(doc(...lists))
            expectRoundTrip(doc(quote(...lists), LISTS.bullet(a, ...lists)))
        }
    })

    it('keeps an empty heading', () => {
        const none = { type: 'heading', attrs: { level: 2 } }
        expect(expectRoundTrip(doc(none, a))).toBe('##\n\na')
        expectRoundTrip(doc(LISTS.bullet(a, none, b), quote(none)))
    })

    it('keeps an empty paragraph in an item', () => {
        for (const kind of kinds) {
            expectRoundTrip(doc(LISTS[kind](a, empty, b), LISTS[kind](empty, a)))
            expectRoundTrip(doc(LISTS[kind](a, empty)))
        }
    })
})

describe('a text that the parser changed or lost', () => {
    const words = (markdown: string) => makeEditor(markdown, mentionExtensions()).getText()

    it('reads a code block with spaces before its fence', () => {
        for (const indent of ['', ' ', '   ']) {
            const loaded = makeEditor(`${indent}\`\`\`js\n${indent}abc\n${indent}\`\`\``)
            expect(getEditorMarkdown(loaded)).toBe('```js\nabc\n```')
        }
    })

    it('keeps a backslash before a mention', () => {
        expectRoundTrip(doc(paragraph(text('a\\'), mention('Ada'))))
    })

    it('does not cut a line that looks like a table', () => {
        expect(words(' **a|b**\n\t| - | - |')).toContain('a|b')
        expectRoundTrip(doc(paragraph(text('a|b')), paragraph(text('\t| - | - |'))))
    })

    it('reads a space that does not break', () => {
        expect(words('a&nbsp;b &nbsp;c')).toBe('a\u00A0b \u00A0c')
        expectRoundTrip(doc(LISTS.bullet(paragraph(text('a\u00A0')), b)))
    })

    // A second save changed these
    it.each([
        '> - &nbsp;\n    **b** _i_',
        '##\n&nbsp;\n  <div>d</div>\n===',
        '> - <div>d</div>\n    * b\n    &nbsp;',
    ])('is the same after the second save: %j', markdown => {
        const saved = getEditorMarkdown(makeEditor(markdown))
        expect(getEditorMarkdown(makeEditor(saved))).toBe(saved)
    })

    it('keeps the brackets in a link and in the image of a link', () => {
        expectRoundTrip(doc(paragraph(link('[a](/b)', '/x'))))
        const marks = link('x', '/x').marks
        const attrs = { src: '/i', alt: '[a] \\ &#93;', marks }
        expectRoundTrip(doc({ type: 'image', attrs }))
    })

    it('keeps the spaces of a paragraph after a list', () => {
        expectRoundTrip(doc(quote(LISTS.bullet(a), paragraph(text('  b')))))
    })

    it('loads an empty quote', () => {
        const editor = makeEditor('>')
        editor.state.doc.check()
        expectRoundTrip(editor.getJSON())
    })

    it('makes no more paragraphs of a table with each save', () => {
        const table = tableOf(a).content?.[0] ?? {}
        expectRoundTrip(doc(table, table, b))
    })
})
