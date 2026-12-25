import { MAX_DEPTH, MAX_HTML_LENGTH, MAX_NODES, plainText } from '@tinycld/core/server/text/html'
import { describe, expect, test } from 'vitest'

test('TestPlainText', async () => {
    const source = '<p>a &amp; b</p><script>x()</script><ul><li>one</li><li>two</li></ul>'
    expect(await plainText(source)).toBe('a & b one two')
})

describe('the text of an HTML fragment', () => {
    test.each([
        ['', ''],
        [' \n ', ''],
        ['a<p>b</p>c', 'a b c'],
        ['un<b>bel</b><i>iev</i>able', 'unbelievable'],
        ['<p>a<br>b</p>', 'a b'],
        ['<p>a&nbsp;\u3000b</p>', 'a b'],
        ['<style>p {}</style><template><p>t</p></template><noscript>n</noscript>x', 'x'],
        ['<svg><style>s</style><text>drawn</text></svg>', 'drawn'],
        ['<!-- hidden --><p>shown</p>', 'shown'],
        ['<table><tr><td>one</td><td>two</td></tr></table>', 'one two'],
        ['x<wbr>y', 'xy'],
        ['<iframe><b>i</b></iframe><noembed><i>e</i></noembed><noframes><i>f</i></noframes>x', 'x'],
    ])('%j gives %j', async (source, text) => {
        expect(await plainText(source)).toBe(text)
    })
})

describe('the limits', () => {
    const codeOf = async (source: string) => {
        try {
            await plainText(source)
        } catch (error) {
            return error instanceof Error && 'code' in error ? error.code : error
        }
    }

    test('a text of the largest length is read, and a longer one is refused', async () => {
        const largest = 'a'.repeat(MAX_HTML_LENGTH)
        expect(await plainText(largest)).toBe(largest)
        expect(await codeOf(`${largest}a`)).toBe('html_too_large')
    })

    test('elements nest to the largest depth, and no deeper', async () => {
        expect(await plainText(`${'<div>'.repeat(MAX_DEPTH)}x`)).toBe('x')
        expect(await codeOf(`${'<div>'.repeat(MAX_DEPTH + 1)}x`)).toBe('html_too_deep')
    })

    test.each(['<ul><li>', '<blockquote>', '<template>', '<b>'])('10,000 nested %s', async open => {
        expect(['html_too_large', 'html_too_deep', 'html_too_many_nodes']).toContain(
            await codeOf(open.repeat(10_000))
        )
    })

    test('a text with too many nodes is refused', async () => {
        expect(await codeOf('<br>'.repeat(MAX_NODES))).toBeUndefined()
        expect(await codeOf('<br>'.repeat(MAX_NODES + 1))).toBe('html_too_many_nodes')
        expect(await codeOf('<!---->'.repeat(MAX_NODES + 1))).toBe('html_too_many_nodes')
    })

    // Each paragraph opens all the formatting elements again, so a small text makes many nodes
    test('the elements that the parser makes again count too', async () => {
        const formatting = Array.from({ length: 100 }, (_, i) => `<b id=${i}>`).join('')
        expect(await codeOf(`<p>${formatting}</p>${'<p>x</p>'.repeat(500)}`)).toBe(
            'html_too_many_nodes'
        )
    })
})
