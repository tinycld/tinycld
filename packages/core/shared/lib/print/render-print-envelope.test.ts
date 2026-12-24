import { renderPrintEnvelope } from '@tinycld/core/shared/lib/print/render-print-envelope'
import { describe, expect, it } from 'vitest'

describe('renderPrintEnvelope', () => {
    it('makes a document of a fragment', () => {
        const page = renderPrintEnvelope('<p>hi</p>', 'body { margin: 0; }', 'Report')
        expect(page.startsWith('<!doctype html>')).toBe(true)
        expect(page).toContain('<meta charset="utf-8">')
        expect(page).toContain('<title>Report</title>')
        expect(page).toContain('<style>\nbody { margin: 0; }\n</style>')
        expect(page).toContain('<body>\n<p>hi</p>\n</body>')
        expect(page.endsWith('</html>')).toBe(true)
    })

    it('does not change the CSS and the fragment of a package', () => {
        const css = '@page { size: letter; margin: 0.5in; } td > p::after { content: "<"; }'
        const fragment = '<section class="cogs"><table><tr><td>&amp;</td></tr></table></section>'
        const page = renderPrintEnvelope(fragment, css, 'Report')
        expect(page).toContain(css)
        expect(page).toContain(fragment)
    })

    it('is the same text for the same document', () => {
        const page = () => renderPrintEnvelope('<p>x</p>', 'p{margin:0}', 'x')
        expect(page()).toBe(page())
    })

    it('keeps the title in its place', () => {
        const page = renderPrintEnvelope('', '', 'a </title><script>b & "c"')
        expect(page).toContain('<title>a &lt;/title&gt;&lt;script&gt;b &amp; &quot;c&quot;</title>')
    })

    it.each(['</style>', '</STYLE >', '</style/x>'])('keeps CSS with %s in its place', end => {
        const page = renderPrintEnvelope('', `p::after{content:"${end}<b>"}`, '')
        const [, styles = ''] = page.split('<style>')
        expect(styles.search(/<\/style/i)).toBe(styles.lastIndexOf('</style>'))
    })

    it('permits no script and no address outside, before all of the document', () => {
        const page = renderPrintEnvelope('<p>x</p>', 'p{}', 'x')
        const [, policy = ''] = /Content-Security-Policy" content="([^"]*)"/.exec(page) ?? []
        expect(policy).toContain("default-src 'none'")
        expect(policy).toContain("img-src 'self' data: blob:")
        expect(policy).not.toContain('script-src')
        expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<title>'))
        // The name of a server in a link would tell its owner who prints
        expect(page).toContain('<meta http-equiv="x-dns-prefetch-control" content="off">')
    })

    it.each([
        ['<META http-equiv="refresh" content="0;url=https://x.test">', '<wbr http-equiv='],
        ['<link rel=preconnect href=//x.test>', '<wbr rel='],
        ['<meta/http-equiv=refresh>', '<wbr/http-equiv='],
        ['<iframe srcdoc="&lt;link rel=preconnect href=//x.test>">', '<wbr srcdoc='],
        ['<Template shadowrootmode=closed>', '<wbr shadowrootmode='],
    ])('takes the function from %s', (tag, left) => {
        expect(renderPrintEnvelope(tag, '', '')).toContain(left)
    })
})
