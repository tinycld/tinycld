import { diffHtml, MAX_HTML_LENGTH } from '@tinycld/core/server/text/htmldiff'
import { defaultTreeAdapter, html, parseFragment, serialize } from 'parse5'
import { describe, expect, test } from 'vitest'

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
