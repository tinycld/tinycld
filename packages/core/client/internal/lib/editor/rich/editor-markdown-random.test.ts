// @vitest-environment happy-dom
//
// Tiptap needs a DOM to mount an editor; core's suite defaults to node.
//
// Random documents and random Markdown, always the same ones: a failure shows its text, and a second run gives it again.
import type { JSONContent } from '@tiptap/core'
import MarkdownIt from 'markdown-it'
import { describe, expect, it } from 'vitest'
import { getEditorMarkdown } from './editor-markdown'
import { makeEditor, mentionExtensions, tableOf } from './markdown-test-editor'

const DOCUMENTS = 150
const SOURCES = 300

/** The mulberry32 generator. */
function randomFrom(seed: number) {
    let state = seed
    function next() {
        state = (state + 0x6d2b79f5) | 0
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
    }
    const below = (limit: number) => Math.floor(next() * limit)
    return {
        below,
        chance: (part: number) => next() < part,
        pick: <T>(items: readonly T[]) => items[below(items.length)],
        times: <T>(most: number, make: () => T) => Array.from({ length: 1 + below(most) }, make),
    }
}
type Random = ReturnType<typeof randomFrom>

const WORDS = [
    'word',
    'Note:',
    '(a)',
    'b',
    '"q"',
    '1. x',
    '12) x',
    '- x',
    '# h',
    '> q',
    '---',
    '===',
    '[ ] t',
    'a_b_',
    '*s*',
    '~~t~~',
    '`c`',
    'a|b',
    'é!',
    '😀',
    '\\',
    '&amp;',
    '<br>',
    '<b>x</b>',
    '++',
    'Dr. Smith',
    '```',
    '| - |',
    '[l](/x)',
    '!',
]
const CODES = [
    '1. x',
    '- y\n\n# z',
    '\tgo\n\t\tx\ty',
    '```\nin\n```',
    '  a\n\n\n b',
    '* * *',
    '**b**',
]
const MARKS = ['bold', 'italic', 'strike', 'code', 'link']

const isEmphasized = (node?: JSONContent) =>
    node?.marks?.some(({ type }) => type === 'bold' || type === 'italic') ?? false

function randomInline(random: Random): JSONContent[] {
    const nodes = random.times(5, (): JSONContent => {
        if (random.chance(0.12)) return { type: 'hardBreak' }
        const picked = MARKS.filter(() => random.chance(0.2))
        // The schema permits no other mark on a code.
        const types = picked.includes('code') ? ['code'] : picked
        const marks = types.map(type =>
            type === 'link' ? { type, attrs: { href: '/a_*b' } } : { type }
        )
        if (random.chance(0.1)) {
            const attrs = { userId: 'u1', name: random.pick(['Ada', 'B*b', 'C|c']) }
            const isPlain = (type: string) => type !== 'code' && type !== 'link'
            return {
                type: 'tinycldMention',
                attrs,
                marks: marks.filter(mark => isPlain(mark.type)),
            }
        }
        return { type: 'text', text: random.times(2, () => random.pick(WORDS)).join(' '), marks }
    })
    // Markdown cannot write each border between two marks with no space at it, such as the end of an italic text that
    // ends with a bold one, before another bold one.
    const spaced = nodes.flatMap((node, index) => {
        const isBorder = isEmphasized(node) && isEmphasized(nodes[index - 1])
        return isBorder ? [{ type: 'text', text: ' ' }, node] : [node]
    })
    // Markdown has no line break at an edge of a paragraph.
    const isBreak = (node?: JSONContent) => node?.type === 'hardBreak'
    const start = spaced.findIndex(node => !isBreak(node))
    return start < 0 ? [] : spaced.slice(start, spaced.findLastIndex(node => !isBreak(node)) + 1)
}

const paragraphOf = (random: Random): JSONContent => ({
    type: 'paragraph',
    content: random.chance(0.12) ? [] : randomInline(random),
})

function listOf(random: Random, depth: number): JSONContent {
    const type = random.pick(['bulletList', 'orderedList', 'taskList'])
    const item = (): JSONContent => ({
        type: type === 'taskList' ? 'taskItem' : 'listItem',
        attrs: type === 'taskList' ? { checked: random.chance(0.5) } : {},
        content: [
            paragraphOf(random),
            ...(random.chance(0.5) ? random.times(2, () => blockOf(random, depth + 1)) : []),
        ],
    })
    const attrs = type === 'orderedList' ? { start: random.pick([1, 1, 0, 9, 42]) } : {}
    return { type, attrs, content: random.times(3, item) }
}

function blockOf(random: Random, depth = 0): JSONContent {
    const kind = random.below(depth > 2 ? 6 : 10)
    if (kind < 2) return paragraphOf(random)
    if (kind === 2) return { type: 'horizontalRule' }
    if (kind === 3) {
        const text = random.pick(CODES)
        const language = random.pick([null, 'go'])
        return { type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] }
    }
    if (kind === 4) {
        return { ...paragraphOf(random), type: 'heading', attrs: { level: 1 + random.below(6) } }
    }
    if (kind === 5) {
        const marks = random.pick([null, null, [{ type: 'link', attrs: { href: '/c' } }]])
        return { type: 'image', attrs: { src: '/i', alt: random.pick(WORDS), marks } }
    }
    if (kind === 6) return tableOf(paragraphOf(random)).content?.[0] ?? {}
    if (kind === 7) {
        return { type: 'blockquote', content: random.times(3, () => blockOf(random, depth + 1)) }
    }
    return listOf(random, depth)
}

/** Each text, code, address and name of a document, with no spaces: Markdown removes some of them. */
function textOf(node: JSONContent): string {
    const { text = '', attrs = {}, content = [] } = node
    const values = [text, attrs.alt, attrs.src, attrs.name]
    return values.join('').replace(/\s/g, '') + content.map(textOf).join('')
}

/** The marks of each character. The serializer moves the spaces out of the marks. */
function marksOf(node: JSONContent): string[] {
    const marks = (node.marks ?? []).map(({ type }) => type).sort()
    const own = [...(node.text ?? '').replace(/\s/g, '')].map(one => [one, ...marks].join(' '))
    return own.concat((node.content ?? []).flatMap(marksOf))
}

/** The marks before the save. A punctuation can lose one: `**Note:**text` is not bold for a reader. */
function keptMarks(before: JSONContent, after: JSONContent): string[] {
    const saved = marksOf(after)
    return marksOf(before).map((marked, index) => {
        const [character, ...marks] = marked.split(' ')
        const [, ...left] = saved[index]?.split(' ') ?? []
        const isMoved = /[\p{P}\p{S}]/u.test(character) && left.every(mark => marks.includes(mark))
        return isMoved ? saved[index] : marked
    })
}

/** The types of the nodes, with no empty paragraph. */
function shapeOf(node: JSONContent): unknown[] {
    const content: JSONContent[] = node.content ?? []
    const isEmpty = node.type === 'paragraph' && textOf(node) === ''
    if (isEmpty) return []
    return [[node.type, node.attrs?.level, node.attrs?.checked, node.attrs?.start]].concat(
        content.flatMap(shapeOf) as never
    )
}

const load = (content: JSONContent | string) => {
    const editor = makeEditor(content, mentionExtensions())
    expect(() => editor.state.doc.check(), JSON.stringify(content)).not.toThrow()
    return { json: editor.getJSON() as JSONContent, markdown: getEditorMarkdown(editor) }
}

const reader = new MarkdownIt('commonmark').enable(['table', 'strikethrough'])

describe('a random document', () => {
    it('keeps its texts and its blocks, and the second save changes nothing', () => {
        for (let seed = 1; seed <= DOCUMENTS; seed++) {
            const random = randomFrom(seed)
            const source = { type: 'doc', content: random.times(4, () => blockOf(random)) }
            const first = load(source)
            const second = load(first.markdown)
            const place = `seed ${seed}:\n${first.markdown}`
            expect(textOf(second.json), place).toBe(textOf(first.json))
            expect(shapeOf(second.json), place).toEqual(shapeOf(first.json))
            expect(marksOf(second.json), place).toEqual(keptMarks(first.json, second.json))
            expect(second.markdown, place).toBe(first.markdown)
        }
    })

    it('has the same lists and rules for another reader', () => {
        for (let seed = 1; seed <= DOCUMENTS; seed++) {
            const random = randomFrom(seed)
            const source = { type: 'doc', content: random.times(4, () => blockOf(random)) }
            const { markdown, json } = load(source)
            const page = document.createElement('div')
            page.innerHTML = reader.render(markdown)
            const place = `seed ${seed}:\n${markdown}`
            const count = (type: string) =>
                JSON.stringify(json).split(`{"type":"${type}"`).length - 1
            expect(page.querySelectorAll('hr').length, place).toBe(count('horizontalRule'))
            expect(page.querySelectorAll('li').length, place).toBe(
                count('listItem') + count('taskItem')
            )
            expect(page.querySelectorAll('pre').length, place).toBe(count('codeBlock'))
        }
    })
})

const LINES = [
    '- a',
    '- [ ] t',
    '- [x]',
    '* b',
    '1. n',
    '2) m',
    '1. ',
    '-',
    'a. x',
    'text',
    'text  ',
    '**Note:**text',
    '**b** _i_',
    '[![i](/i)](/c)',
    'x ![i](/i) y',
    '**[[@u1|Ada]]**',
    '---',
    '***',
    '===',
    '# h',
    '##',
    '```',
    '~~~',
    '| h | i |',
    '| - | - |',
    '| c | [[@u1\\|Bo]] |',
    '<div>d</div>',
    '<b>e',
    '&nbsp;',
    '&#116;',
    '&copy; &#x27;',
    '[TODO]: fix',
    '[^1]: word',
    'see [TODO]',
    '<!-- x -->',
    'a <!-- y --> b',
    '```x```',
    '',
    '',
]
const INDENTS = ['', '', '', '  ', '   ', '    ', '\t', '> ', '> - ', ' ']

describe('a random Markdown', () => {
    it('loads, keeps its words, and the second save changes nothing', () => {
        for (let seed = 1; seed <= SOURCES; seed++) {
            const random = randomFrom(seed)
            const line = () => random.pick(INDENTS) + random.pick(LINES)
            const source = random.times(8, line).join('\n')
            const place = `seed ${seed}: ${JSON.stringify(source)}`
            const first = load(source)
            const text = textOf(first.json)
            for (const word of source.match(/Ada|Bo|Note|text|TODO|<!--/g) ?? []) {
                expect(text, place).toContain(word)
            }
            const second = load(first.markdown)
            expect(textOf(second.json), `${place}\n=>\n${first.markdown}`).toBe(text)
            expect(second.markdown, place).toBe(first.markdown)
        }
    })
})
