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
    doc,
    hardBreak,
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

/** Loads the Markdown, edits it, and checks that a second load gives the same document. */
function loadAndEdit(markdown: string) {
    const editor = makeEditor(markdown, mentionExtensions())
    editor.state.doc.check()
    const loaded: JSONContent = editor.getJSON()
    const written = getEditorMarkdown(editor)
    const again = makeEditor(written, mentionExtensions())
    expect(again.getJSON(), written).toEqual(loaded)
    expect(getEditorMarkdown(again)).toBe(written)

    editor.commands.insertContentAt(editor.state.doc.content.size, paragraph(text('new')))
    editor.state.doc.check()
    expect(editor.getText()).toContain('new')
    return { loaded, written }
}

function countOf(node: JSONContent, type: string): number {
    const inside = (node.content ?? []).reduce((sum, child) => sum + countOf(child, type), 0)
    return inside + (node.type === type ? 1 : 0)
}

/** The types of the blocks, and the text of each block with text. */
function blocksOf(node: JSONContent): string[] {
    return (node.content ?? []).map(child => {
        const inline = child.content?.map(part => part.text ?? part.type).join('')
        return inline ? `${child.type}:${inline}` : String(child.type)
    })
}

describe('an image inside a line of Markdown', () => {
    const lines = [
        'x ![a](/i) y',
        '![a](/i)',
        '![a](/i) ![b](/b)',
        '![a](/i) y',
        'x ![a](/i)',
        'x ![a](/i) [[@u1|Ada]]',
        '[[@u1|Ada]] see ![a](/i)',
        '[[@u1|Ada]]\n![a](/i)',
        '[[@u1|Ada]] ![a](/i)',
        '![a](/i) [[@u1|Ada]]',
        '**x ![a](/i)** [[@u1|Ada]]',
    ]
    const places: Record<string, (line: string) => string> = {
        paragraph: line => line,
        heading: line => `## ${line.replace('\n', ' ')}`,
        'list item': line => `- ${line.replace('\n', '\n  ')}`,
        'ordered list item': line => `1. ${line.replace('\n', '\n   ')}`,
        'task item': line => `- [ ] ${line.replace('\n', ' ')}`,
        quote: line => `> ${line.replace('\n', '\n> ')}`,
        'table cell': line => `| h |\n| - |\n| ${line.replace('\n', ' ').replace('|', '\\|')} |`,
    }
    const cases = Object.keys(places).flatMap(place => lines.map(line => ({ place, line })))

    it.each(cases)('is a block in a $place: $line', ({ place, line }) => {
        const { loaded } = loadAndEdit(places[place](line))
        expect(countOf(loaded, 'image')).toBe(line.split('![').length - 1)
        expect(countOf(loaded, 'tinycldMention')).toBe(line.includes('@') ? 1 : 0)
    })

    it('has the texts before and after it as paragraphs, with no space at an edge', () => {
        const { loaded } = loadAndEdit('x ![a](/i) y')
        expect(blocksOf(loaded)).toEqual(['paragraph:x', 'image', 'paragraph:y'])
    })

    it('stays a block after a later load into the same editor', () => {
        const editor = makeEditor('', mentionExtensions())
        editor.commands.setContent('x ![a](/i) [[@u1|Ada]]', { contentType: 'markdown' })
        editor.state.doc.check()
        expect(blocksOf(editor.getJSON())).toEqual([
            'paragraph:x',
            'image',
            'paragraph:tinycldMention',
        ])
    })

    it.each([
        ['![a](/a) ![b](/b)', ['image', 'image']],
        ['x ![a](/i) y', ['paragraph:x', 'image', 'paragraph:y']],
        ['a<br><br>![b](/b)', ['paragraph:a', 'image']],
        ['![b](/b)<br> <br>a', ['image', 'paragraph:a']],
    ])('has clean edges in a table cell: %s', (cell, blocks) => {
        const { loaded } = loadAndEdit(`| h |\n| - |\n| ${cell} |`)
        const loadedCell = loaded.content?.[0].content?.[1].content?.[0]
        expect(blocksOf(loadedCell ?? {})).toEqual(blocks)
    })
})

describe('the text beside a mention', () => {
    const marked = (type: string, value: string): JSONContent => ({
        type: 'text',
        text: value,
        marks: [{ type }],
    })
    const nameless: JSONContent = { type: 'tinycldMention', attrs: { userId: 'u1', name: null } }

    const after: [string, JSONContent][] = [
        ['(x)', text('(x)')],
        ['()', text('()')],
        ['[x]', text('[x]')],
        ['[]', text('[]')],
        [': /x', text(': /x')],
        ['a bold (x)', bold('(x)')],
        ['an italic (x)', marked('italic', '(x)')],
        ['a code (x)', code('(x)')],
        ['a link (x)', link('(x)')],
        ['a mention', mention('Bo')],
    ]

    it.each(after)('does not make a link of it: %s', (_name, next) => {
        for (const person of [mention('Ada'), nameless]) {
            const contents = [
                [person, next],
                [text('a!'), person, next],
                [bold('a!'), person, next],
            ]
            for (const content of contents) {
                const inline = paragraph(...content)
                for (const source of [doc(inline, quote(inline)), tableOf(inline)]) {
                    const result = roundTrip(source, mentionExtensions)
                    expect(result.after, result.markdown).toEqual(result.before)
                    expect(result.again).toBe(result.markdown)
                }
            }
        }
    })

    it('has a backslash only before the parenthesis that needs it', () => {
        const source = doc(paragraph(mention('Ada'), text('(x) (y)')))
        expect(getEditorMarkdown(makeEditor(source, mentionExtensions()))).toBe(
            '[[@u1|Ada]]\\(x) (y)'
        )
        const spaced = doc(paragraph(mention('Ada'), text(' (x)')))
        expect(getEditorMarkdown(makeEditor(spaced, mentionExtensions()))).toBe('[[@u1|Ada]] (x)')
    })

    it.each(['a%C3%A9', 'a%80', 'a%zz', '50%'])('leaves %s in a name as text', name => {
        const editor = makeEditor(`[[@u1|${name}]]`, mentionExtensions())
        const loaded: JSONContent = editor.getJSON()
        expect(loaded.content?.[0].content?.[0].attrs?.name).toBe(name)
    })

    it('keeps a control character of a name', () => {
        const source = doc(paragraph(mention('a\u0001b\u0085c\u007Fd')))
        const { before, after: read } = roundTrip(source, mentionExtensions)
        expect(read).toEqual(before)
    })
})

const taskList = (...content: JSONContent[]): JSONContent => ({
    type: 'taskList',
    content: [{ type: 'taskItem', attrs: { checked: false }, content }],
})
const LISTS: Record<string, (...content: JSONContent[]) => JSONContent> = {
    bullet: (...content) => list('bulletList', ...content),
    ordered: (...content) => list('orderedList', ...content),
    task: taskList,
}

describe('the first line of a list item', () => {
    it.each(['Dr. Smith', 'E. coli', 'OK. fine', 'a) b'])('has no backslash for %s', value => {
        const line = paragraph(text(value))
        const inner = paragraph(text('in'))
        const write = (source: JSONContent) => {
            const { markdown, before, after } = roundTrip(doc(source))
            expect(after, markdown).toEqual(before)
            return markdown
        }
        expect(write(LISTS.bullet(line))).toBe(`- ${value}`)
        expect(write(LISTS.ordered(line))).toBe(`1. ${value}`)
        expect(write(LISTS.task(line))).toBe(`- [ ] ${value}`)
        expect(write(LISTS.bullet(inner, LISTS.bullet(line)))).toBe(`- in\n  - ${value}`)
        expect(write(LISTS.ordered(line, LISTS.bullet(inner)))).toBe(`1. ${value}\n  - in`)
        expect(write(LISTS.task(line, LISTS.task(inner)))).toBe(`- [ ] ${value}\n  - [ ] in`)
        // The parser makes a list of this line when the item has more blocks.
        expect(write(LISTS.bullet(line, LISTS.bullet(inner)))).toContain('\\')
    })

    it('has no backslash when more lines follow in an ordered list or a task list', () => {
        const line = paragraph(text('Dr. Smith'), hardBreak, text('x'))
        for (const [kind, start] of [
            ['ordered', '1. '],
            ['task', '- [ ] '],
        ]) {
            const { markdown, before, after } = roundTrip(doc(LISTS[kind](line)))
            // The parser puts the second line of a task outside its list.
            if (kind === 'ordered') expect(after, markdown).toEqual(before)
            expect(markdown.startsWith(`${start}Dr. Smith`), markdown).toBe(true)
        }
    })

    it('has a backslash for a number', () => {
        const source = doc(LISTS.bullet(paragraph(text('1. x'))))
        expect(getEditorMarkdown(makeEditor(source))).toBe('- 1\\. x')
    })
})

describe('an empty item in a list item', () => {
    const kinds = Object.keys(LISTS)
    const cases = kinds.flatMap(outer => kinds.map(inner => ({ outer, inner })))
    const x = paragraph(text('x'))
    const empty: JSONContent = { type: 'paragraph' }

    it.each(cases)('stays an item: $inner in $outer', ({ outer, inner }) => {
        const sources = [
            LISTS[outer](x, LISTS[inner](empty)),
            LISTS[outer](x, LISTS[inner](empty), paragraph(text('y'))),
            LISTS[outer](x, LISTS[inner](x, LISTS[inner](empty))),
            LISTS[outer](empty, LISTS[inner](empty)),
        ]
        for (const source of sources.flatMap(item => [doc(item, x), doc(quote(item))])) {
            const { markdown, before, after, again } = roundTrip(source)
            expect(after, markdown).toEqual(before)
            expect(again).toBe(markdown)
            expect(new MarkdownIt('commonmark').render(markdown)).not.toContain('<h')
        }
    })

    it.each(kinds)('does not take the paragraph after a %s list out of its item', inner => {
        for (const first of [x, empty]) {
            const source = doc(LISTS.bullet(first, LISTS[inner](x), paragraph(text('y'))))
            const { markdown, before, after } = roundTrip(source)
            expect(after, markdown).toEqual(before)
        }
    })

    it('has an empty line before it only when it is the first one after a text', () => {
        const item = (...content: JSONContent[]) => ({ type: 'listItem', content })
        const inner = { type: 'bulletList', content: [item(x), item(empty)] }
        const source = doc(list('bulletList', x, inner))
        expect(getEditorMarkdown(makeEditor(source))).toBe('- x\n  - x\n  -')
        expect(getEditorMarkdown(makeEditor(doc(list('bulletList', x, LISTS.bullet(empty)))))).toBe(
            '- x\n\n  -'
        )
    })
})
