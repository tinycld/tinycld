import { diffSteps } from '@tinycld/core/server/internal/text/diff'
import { parseSteps } from '@tinycld/core/server/internal/text/parse'
import { atOnce } from '@tinycld/core/server/internal/text/turns'
import { diffHtml as diffInTurns, MAX_HTML_LENGTH } from '@tinycld/core/server/text/htmldiff'
import { defaultTreeAdapter, html, parseFragment, serialize } from 'parse5'
import { describe, expect, test } from 'vitest'

// The result of `diffHtml` with no waits. `turns.test.ts` tests its turns, and `text-runtime.test.ts` the time of its steps in the server
const diffHtml = (from: string, to: string) => atOnce(diffSteps(from, to))

test('diffHtml gives the result of its steps', async () => {
    const from = '<p>the quick fox</p><ul><li>a</li></ul>'
    const to = '<p>the slow fox</p><ul><li>b</li></ul>'
    expect(await diffInTurns(from, to)).toBe(diffHtml(from, to))
})

// The tokenizer takes a text in large parts. A part ends where the text is of another kind
test('a text with each kind of character between words is read as parse5 reads it', () => {
    const marks = [' ', '  ', '\n', '\r\n', '\t', '\f', '&amp;', '&', '<b>x</b>', '\0', '😀', '<']
    const inner = marks.map((mark, i) => `word ${i} and more${mark}`).join('')
    // Over one part of the parser, so that words are cut between two of them
    const table = '<table> \n x y <tr><td>c d</td> e f</tr></table><ul> g h <li>i</ul>'
    const source = `<p>${inner.repeat(40)}</p><pre>\n${inner}</pre>${table}<textarea> j k</textarea>`
    const expected = serialize(treeOf(source))
    const childNodes = atOnce(parseSteps(source))
    expect(serialize({ ...treeOf(''), childNodes })).toBe(expected)
})

const mustDiff = (from: string, to: string) =>
    diffHtml(from, to)
        .trim()
        .replace(/>\s*\n\s*</g, '><')

const words = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => `${prefix}${i} `).join('')

const count = (text: string, part: string) => text.split(part).length - 1

test('TestDiff_Identical', () => {
    expect(mustDiff('<p>a</p><p>b</p>', '<p>a</p><p>b</p>')).toBe('<p>a</p><p>b</p>')
})

test('TestDiff_InsertedParagraph', () => {
    expect(mustDiff('<p>a</p><p>b</p>', '<p>a</p><p>new words here</p><p>b</p>')).toBe(
        '<p>a</p><p data-diff="ins">new words here</p><p>b</p>'
    )
})

test('TestDiff_DeletedParagraph', () => {
    expect(mustDiff('<p>a</p><p>gone for good</p><p>b</p>', '<p>a</p><p>b</p>')).toBe(
        '<p>a</p><p data-diff="del">gone for good</p><p>b</p>'
    )
})

test('TestDiff_WordChange', () => {
    expect(mustDiff('<p>the quick brown fox</p>', '<p>the slow brown fox</p>')).toBe(
        '<p>the <del>quick</del> <ins>slow</ins> brown fox</p>'
    )
})

test('TestDiff_FormatOnly', () => {
    expect(mustDiff('<p>bold</p>', '<p><strong>bold</strong></p>')).toBe(
        '<p data-changed="format"><strong>bold</strong></p>'
    )
})

test('TestDiff_ListItems', () => {
    const from = '<ul><li>one</li><li>two</li></ul>'
    const to = '<ul><li>one</li><li>added item</li><li>two</li></ul>'
    expect(mustDiff(from, to)).toBe(
        '<ul><li>one</li><li data-diff="ins">added item</li><li>two</li></ul>'
    )
})

test('TestDiff_EmptyFromMarksAllInserted', () => {
    expect(mustDiff('', '<p>first</p><p>second</p>')).toBe(
        '<p data-diff="ins">first</p><p data-diff="ins">second</p>'
    )
})

test('TestDiff_KeepsArticleWrapper', () => {
    const from = '<article class="tinycld-text"><p>a</p></article>'
    const to = '<article class="tinycld-text"><p>a</p><p>b</p></article>'
    expect(mustDiff(from, to)).toBe(
        '<article class="tinycld-text"><p>a</p><p data-diff="ins">b</p></article>'
    )
})

test('TestDiff_EscapesText', () => {
    expect(mustDiff('<p>a &lt;b&gt; c</p>', '<p>a &lt;script&gt; c</p>')).not.toContain('<script>')
})

test('TestDiff_ChangedTableKeepsItsStructure', () => {
    const table = (word: string) =>
        `<table><tbody><tr><td>alpha beta ${word}</td></tr></tbody></table>`
    expect(mustDiff(table('gamma'), table('delta'))).toBe(
        '<table data-diff="del"><tbody><tr><td>alpha beta gamma</td></tr></tbody></table>' +
            '<table data-diff="ins"><tbody><tr><td>alpha beta delta</td></tr></tbody></table>'
    )
})

test('TestDiff_ChangedParagraphKeepsImageAndBreak', () => {
    const got = mustDiff(
        '<p>see the <img src="x.png"> picture<br>now</p>',
        '<p>look at the <img src="x.png"> picture<br>now</p>'
    )
    expect(count(got, '<img src="x.png"/>')).toBe(2)
    expect(count(got, '<br/>')).toBe(2)
    expect(got).toContain('data-diff="del"')
    expect(got).toContain('data-diff="ins"')
})

test('TestDiff_InlineFormattingStillGetsWordMarks', () => {
    const got = mustDiff(
        '<p>the <strong>quick</strong> fox</p>',
        '<p>the <strong>slow</strong> fox</p>'
    )
    expect(got).toContain('<del>quick</del>')
    expect(got).toContain('<ins>slow</ins>')
})

test('TestDiff_HugeChangedBlockSkipsWordDiff', () => {
    const got = mustDiff(`<p>${words('w', 4000)}old</p>`, `<p>${words('w', 4000)}new</p>`)
    expect(got).not.toContain('<del>')
    expect(got).toContain('data-diff="ins"')
})

test('TestDiff_TooManyBlocksShowsNoteInsteadOfDiffing', () => {
    const blocks = (side: string) =>
        Array.from({ length: 2500 }, (_, i) => `<p>${side} ${i}</p>`).join('')
    expect(mustDiff(blocks('from'), blocks('to'))).toContain('data-changed="too-large"')
})

// Each of these is a defect of the Go code
describe('where the result is not that of the Go code', () => {
    test.each([
        // A word that is half bold is one word
        ['<p>un<b>bel</b>ievable</p>', '<p>unbelievable</p>', 'data-changed="format"'],
        // A text with no element gets its mark too
        ['', 'loose text', '<span data-diff="ins">loose text</span>'],
        ['loose text', '', '<span data-diff="del">loose text</span>'],
        // An empty block shows no markup as text
        [
            '<p class="a"></p>',
            '<p class="b"></p>',
            '<p class="a" data-diff="del"></p><p class="b" data-diff="ins"></p>',
        ],
        // A block with the text of a tag is not that tag
        ['<p>&lt;hr&gt;</p>', '<hr>', '<p data-diff="del">&lt;hr&gt;</p><hr data-diff="ins"/>'],
        // Word marks would lose the lines of the code
        [
            '<pre>a b\nc</pre>',
            '<pre>a b\nd</pre>',
            '<pre data-diff="del">a b\nc</pre><pre data-diff="ins">a b\nd</pre>',
        ],
        // A no-break space is a part of its word
        [
            '<p>a b c one two</p>',
            '<p>a b c one&nbsp;two</p>',
            '<del>one two</del> <ins>one\u00a0two</ins>',
        ],
        // A space between two inline parts stays
        ['', '<b>a</b> <i>b</i>', '<b data-diff="ins">a</b> <i data-diff="ins">b</i>'],
        // The text of the document cannot make a mark
        ['<p data-diff="del">a</p>', '<p data-diff="del" data-changed="x">a</p>', '<p>a</p>'],
        // A text in a list and not in an item stays
        [
            '',
            '<ul>stray<li>a</li></ul>',
            '<ul><span data-diff="ins">stray</span><li data-diff="ins">a</li></ul>',
        ],
        // Two lists stay two lists
        [
            '',
            '<ol><li>a</li></ol><ol start="5"><li>b</li></ol>',
            '<ol><li data-diff="ins">a</li></ol><ol start="5"><li data-diff="ins">b</li></ol>',
        ],
    ])('%j to %j', (from, to, part) => {
        expect(diffHtml(from, to)).toContain(part)
    })

    test('the note for a too large document keeps the items in their list', () => {
        const items = (side: string) => `<ul>${`<li>${side}</li>`.repeat(2100)}</ul>`
        expect(diffHtml(items('a'), items('b'))).toContain('</p><ul><li>b</li><li>b</li>')
    })
})

test('a deleted item stays in the list of the items around it', () => {
    const got = diffHtml('<ul><li>a</li><li>gone now</li></ul>', '<ul class="x"><li>a</li></ul>')
    expect(got).toBe(
        '<ul class="x"><li data-changed="format">a</li><li data-diff="del">gone now</li></ul>'
    )
})

describe('a list', () => {
    test.each([
        ['<ol><li>a</li></ol>', '<ul><li>a</li></ul>', '<ul><li data-changed="format">a</li></ul>'],
        [
            '<ol start="1"><li>a</li></ol>',
            '<ol start="7"><li>a</li></ol>',
            '<ol start="7"><li data-changed="format">a</li></ol>',
        ],
        // The second part of a list that a removed block splits goes on with its numbers
        [
            '<ol><li>a</li></ol><p>gone</p><ol start="2"><li>b</li></ol>',
            '<ol><li>a</li><li>b</li></ol>',
            '<ol><li>a</li></ol><p data-diff="del">gone</p><ol start="2"><li data-changed="format">b</li></ol>',
        ],
        [
            '<ol start="4"><li>a</li><li>b</li></ol>',
            '<p>new</p><ol start="4"><li>a</li><li>b</li></ol>',
            '<p data-diff="ins">new</p><ol start="4"><li>a</li><li>b</li></ol>',
        ],
        // Two removed lists stay two
        [
            '<ol><li>a</li></ol><ol start="5"><li>b</li></ol>',
            '',
            '<ol><li data-diff="del">a</li></ol><ol start="5"><li data-diff="del">b</li></ol>',
        ],
    ])('%j to %j', (from, to, out) => {
        expect(diffHtml(from, to)).toBe(out)
    })
})

test('the first line break of a preformatted block stays', () => {
    expect(diffHtml('', '<pre>\n\nx</pre>')).toBe('<pre data-diff="ins">\n\nx</pre>')
})

test.each([
    ['<ol reversed><li>a</li></ol><p>g</p><ol reversed><li>b</li></ol>', '<ol reversed>', '1'],
    ['<ol><li value="10">a</li></ol><p>g</p><ol start="11"><li>b</li></ol>', '<ol>', '11'],
])('a split list goes on with its numbers: %s', (from, open, number) => {
    const first = from.includes('value') ? '<li value="10">a</li>' : '<li>a</li>'
    const got = diffHtml(from, `${open}${first}<li>b</li></ol>`)
    expect(got.split('<p data-diff="del">g</p>')[1]).toContain(`start="${number}"`)
})

test('the first part of a split reversed list counts all the items', () => {
    const from = '<ol reversed><li>a</li></ol><p>g</p><ol reversed><li>b</li></ol>'
    expect(diffHtml(from, '<ol reversed><li>a</li><li>b</li></ol>')).toContain(
        '<ol reversed="" start="2">'
    )
})

test('one new list stays one when the items around a removed one were two lists', () => {
    const from = '<ol><li>a</li><li>x</li></ol><ol><li>y</li><li>c</li></ol>'
    expect(diffHtml(from, '<ol><li>a</li><li>c</li></ol>')).toBe(
        '<ol><li>a</li><li data-diff="del">x</li><li data-diff="del">y</li><li>c</li></ol>'
    )
})

// A generator with a fixed seed, so that each run has the same documents
function documents(seed: number) {
    let state = seed
    const below = (n: number) => {
        state = (state * 48_271) % 2_147_483_647
        return state % n
    }
    const some = <T>(most: number, make: (i: number) => T) =>
        Array.from({ length: below(most + 1) }, (_, i) => make(i))
    const word = () => ['a', 'b', 'c', 'd'][below(4)]
    const text = () => [word(), ...some(2, word)].join(' ')
    // Each list of one document has its own class, so a test can tell its parts from another list
    return (name: string) =>
        some(6, i => {
            if (below(3) === 0) return `<p>${text()}</p>`
            const tag = below(2) === 0 ? 'ul' : 'ol'
            const items = [text(), ...some(3, text)].map(item => `<li>${item}</li>`)
            return `<${tag} class="${name}${i}">${items.join('')}</${tag}>`
        }).join('')
}

interface Tree {
    nodeName: string
    value?: string
    attrs?: { name: string; value: string }[]
    childNodes?: Tree[]
}

const attrOf = (node: Tree, name: string) => node.attrs?.find(attr => attr.name === name)?.value

const isRemoved = (node: Tree) => attrOf(node, 'data-diff') === 'del' || node.nodeName === 'del'

const newText = (node: Tree): string =>
    isRemoved(node) ? '' : (node.value ?? (node.childNodes ?? []).map(newText).join(''))

const wordsOf = (node: Tree) => newText(node).split(/\s+/).filter(Boolean).join(' ')

/**
 * The new document of a compare: each removed part away and each mark open. Two parts of a list are one again only when a
 * removed block that is not an item was between them.
 */
function newDocument(source: string) {
    const blocks: { kind: string; items: string[] }[] = []
    let isSplit = false
    for (const node of (treeOf(source) as unknown as Tree).childNodes ?? []) {
        const isList = node.nodeName === 'ul' || node.nodeName === 'ol'
        if (isRemoved(node)) isSplit = true
        if (isRemoved(node)) continue
        const items = (isList ? (node.childNodes ?? []) : [node])
            .filter(item => !isRemoved(item))
            .map(wordsOf)
        if (items.length === 0) continue
        const kind = `${node.nodeName}.${attrOf(node, 'class') ?? ''}`
        const last = blocks.at(-1)
        if (isList && isSplit && last?.kind === kind) last.items.push(...items)
        else blocks.push({ kind, items })
        isSplit = false
    }
    return blocks
}

test('a compare with its marks taken out is the new document', () => {
    for (let seed = 1; seed <= 3000; seed += 1) {
        const make = documents(seed)
        const from = make('f')
        const to = make('t')
        expect([from, to, newDocument(diffHtml(from, to))]).toEqual([from, to, newDocument(to)])
    }
})

test('an output that would be too long gives the note and the new document', () => {
    const from = Array.from({ length: 700 }, (_, i) => `<ul><li>k${i}</ul><p>g${i}</p>`).join('')
    const items = Array.from({ length: 700 }, (_, i) => `<li>k${i}</li>`).join('')
    const to = `<ul title="${'t'.repeat(80_000)}">${items}</ul>`
    const got = diffHtml(from, to)
    expect(got).toContain('data-changed="too-large"')
    expect(got.endsWith(to)).toBe(true)
})

// The parser makes a formatting element again in each block, with all its attributes
test('attributes that the parser writes again count in the length', () => {
    const source = `<p><b title="${'t'.repeat(5000)}"></p>${'<p>x</p>'.repeat(100)}`
    expect(() => diffHtml('', source)).toThrowError(
        expect.objectContaining({ code: 'html_too_large' })
    )
})

const ATTACKS = [
    '<script>alert(1)</script>',
    '<style><img src=x onerror=alert(1)></style>',
    '<!--<img src=x onerror=alert(1)>-->',
    '<!--><img src=x onerror=alert(1)>',
    '<![CDATA[<img src=x onerror=alert(1)>]]>',
    '<?php <img src=x onerror=alert(1)> ?>',
    '<template><img src=x onerror=alert(1)></template>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
    '<svg><style><img src=x onerror=alert(1)></style></svg>',
    '<svg></p><style><a id="</style><img src=x onerror=alert(1)>">',
    '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=alert(1)&gt;">',
    '<math><annotation-xml encoding="text/html"><img src=x onerror=alert(1)></annotation-xml></math>',
    '<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>',
    '<xmp><img src=x onerror=alert(1)></xmp>',
    '<iframe><img src=x onerror=alert(1)></iframe>',
    '<noembed><img src=x onerror=alert(1)></noembed>',
    '<noframes><img src=x onerror=alert(1)></noframes>',
    '<plaintext><img src=x onerror=alert(1)>',
    '<textarea></textarea&gt;&lt;img src=x onerror=alert(1)&gt;</textarea>',
    '<title>&lt;/title&gt;&lt;img src=x onerror=alert(1)&gt;</title>',
    '<p title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">a</p>',
    '<p>&lt;img src=x onerror=alert(1)&gt;</p>',
    '<p>a &lt;/p&gt;&lt;script&gt; b</p>',
    '<listing>\n&lt;img src=x onerror=alert(1)&gt;</listing>',
    '<select><template><img src=x onerror=alert(1)></template></select>',
]

/** The tree of a fragment, as a browser reads it in a `div`. */
function treeOf(source: string) {
    const context = defaultTreeAdapter.createElement('body', html.NS.HTML, [])
    return parseFragment(context, source, {})
}

interface Node {
    nodeName: string
    attrs?: { name: string }[]
    childNodes?: Node[]
}

function allNodes(node: Node): Node[] {
    return [node, ...(node.childNodes ?? []).flatMap(allNodes)]
}

describe.each(ATTACKS)('%s', attack => {
    const inParagraph = `<p>before ${attack} after</p>`

    test.each([
        ['added', '', attack],
        ['removed', attack, ''],
        ['changed in a block', '<p>before after</p>', inParagraph],
        ['unchanged', attack, attack],
    ])('%s makes no markup that the input does not have', (_case, from, to) => {
        const out = diffHtml(from, to)
        const tree = treeOf(out)
        // What the browser reads is what was written
        expect(treeOf(serialize(tree))).toEqual(tree)
        const nodes = allNodes(tree as unknown as Node)
        const names = nodes.map(node => node.nodeName)
        for (const name of ['script', 'style', 'template', 'noscript', 'svg', 'math', '#comment'])
            expect(names).not.toContain(name)
        // No handler that was text or a comment in the input is an attribute now
        const handlers = (of: Node[]) =>
            of.flatMap(node => node.attrs ?? []).filter(attr => attr.name.startsWith('on')).length
        const inputs = [from, to].flatMap(source => allNodes(treeOf(source) as unknown as Node))
        expect(handlers(nodes)).toBeLessThanOrEqual(handlers(inputs))
    })
})

// It is no sanitizer: the attributes of an element stay, as in the Go code
test('an attribute of an element of the input stays', () => {
    const source = '<p onclick="x()"><a href="javascript:x()">go</a></p>'
    expect(diffHtml(source, source)).toBe(source)
})

test('a text that is too long is refused', () => {
    const long = 'a'.repeat(MAX_HTML_LENGTH + 1)
    for (const [from, to] of [
        [long, ''],
        ['', long],
    ]) {
        expect(() => diffHtml(from, to)).toThrowError(
            expect.objectContaining({ code: 'html_too_large' })
        )
    }
})

// The Go code limits each table. Many tables of that size would take longer than a call may
test('after the work for the word marks, a changed block shows removed and added', () => {
    const blocks = (end: string) =>
        Array.from({ length: 20 }, (_, i) => `<p>s${i}${end} ${words('w', 900)}${end}</p>`).join('')
    const got = diffHtml(blocks('old'), blocks('new'))
    expect(got).toContain('<del>s0old</del>')
    expect(got).toContain('<p data-diff="del">s19old')
})
