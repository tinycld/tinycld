import { surfaceDocument } from '@tinycld/core/client/internal/file-viewer/surface-document'
import { expect, it } from 'vitest'

const origin = 'https://app.test'
const pageOf = (html: string, css = '') => surfaceDocument({ html, css, origin }).page
const nonceOf = (page: string) => /<script nonce="([^"]*)"/.exec(page)?.[1]

it('has the fragment and the CSS of the package', () => {
    const page = pageOf('<p>&amp;</p>', '.a > b { margin: 0 }')
    expect(page).toContain('<p>&amp;</p>')
    expect(page).toContain('.a > b { margin: 0 }')
})

it('has a new nonce for each document, which its policy names', () => {
    const pages = [pageOf('a'), pageOf('a')]
    const nonces = pages.map(nonceOf)
    expect(new Set(nonces).size).toBe(2)
    for (const [index, nonce] of nonces.entries()) {
        expect(nonce).toMatch(/^[0-9a-f]{32}$/)
        expect(pages[index]).toContain(`script-src 'nonce-${nonce}'`)
    }
})

it('gives the nonce as the key of the messages', () => {
    const { page, key } = surfaceDocument({ html: '', css: '', origin })
    expect(key).toBe(nonceOf(page))
})

it('has its policy, its base and its script before the fragment, which can swallow all after it', () => {
    const page = pageOf('<!-- <textarea>')
    const places = [
        'Content-Security-Policy',
        '<meta http-equiv="x-dns-prefetch-control" content="off">',
        '<base ',
        '<script ',
        '<!-- <textarea>',
    ]
    const found = places.map(text => page.indexOf(text))
    expect(found).not.toContain(-1)
    expect(found).toEqual(found.toSorted((a, b) => a - b))
    expect(page).toContain('src="https://app.test/html-surface.js"')
})

it.each([
    '<meta http-equiv="refresh" content="0;url=https://x.test">',
    '<LINK rel=preconnect href=//x.test>',
    '<iframe srcdoc="<p>x</p>">',
    '<template shadowrootmode="closed">',
])('takes the function from %s', tag => {
    const page = pageOf(`<p>x</p>${tag}`)
    expect(page).not.toContain(tag)
    expect(page).toContain('<p>x</p><wbr ')
})

it('permits images of the server, and no connection and no form', () => {
    const page = pageOf('')
    for (const part of [
        "default-src 'none'",
        'img-src https://app.test data: blob:',
        "form-action 'none'",
    ]) {
        expect(page).toContain(part)
    }
})

it('keeps CSS with the end of a style element in its place', () => {
    expect(pageOf('', 'a{}</style><b>')).toContain('a{}<\\/style><b>')
})

it('tells its script how many pictures load at one time, and changes nothing else', () => {
    const plain = surfaceDocument({ html: '', css: '', origin })
    const queued = surfaceDocument({ html: '', css: '', origin, imagesAtOnce: 4 })
    const without = (document: { page: string; key: string }) =>
        document.page.replaceAll(document.key, 'nonce')
    expect(without(plain)).not.toContain('data-images-at-once')
    expect(without(queued)).toBe(
        without(plain).replace('<script ', '<script data-images-at-once="4" ')
    )
})

it.each([
    [0.5, 1],
    [16, 16],
    [1000, 16],
    // A number that is not finite would end in an endless loop, or load nothing
    [Number.POSITIVE_INFINITY, 16],
    [Number.NaN, 16],
])('gives from 1 to 16 pictures at a time: %s', (imagesAtOnce, given) => {
    const { page } = surfaceDocument({ html: '', css: '', origin, imagesAtOnce })
    expect(page).toContain(`data-images-at-once="${given}"`)
})
