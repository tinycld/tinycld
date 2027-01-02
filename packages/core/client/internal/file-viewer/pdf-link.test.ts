import { pdfLinkOf } from '@tinycld/core/client/internal/file-viewer/pdf-link'
import { describe, expect, test } from 'vitest'

// The PDF is a file of a stranger. The question must name the host that the device then opens
describe('a link of a PDF', () => {
    test.each([
        ['https://example.org', 'example.org'],
        ['HTTPS://Example.ORG/a?b=1#c', 'example.org'],
        ['http://example.org:8080/a@b', 'example.org:8080'],
        ['https://[::1]/x', '[::1]'],
        ['https://xn--bcher-kva.example/', 'xn--bcher-kva.example'],
        // The host ends at "#" and "?", so what comes after is no part of it
        ['https://evil.example#@bank.example', 'evil.example'],
        ['https://evil.example?@bank.example', 'evil.example'],
    ])('%s goes to %s', (url, host) => {
        expect(pdfLinkOf(url)).toEqual({ url, kind: 'web', to: host })
    })

    // The sentence ends with a dot of its own
    test.each([
        ['https://example.org./a', 'example.org'],
        ['https://example.org.:8080', 'example.org:8080'],
    ])('%s names the host with no dot at its end', (url, host) => {
        expect(pdfLinkOf(url)).toEqual({ url, kind: 'web', to: host })
    })

    test.each([
        ['https://example.org/a b', 'https://example.org/a%20b'],
        ['https://example.org/å?q=ö#é', 'https://example.org/%C3%A5?q=%C3%B6#%C3%A9'],
        ['https://example.org/%20/🙂', 'https://example.org/%20/%F0%9F%99%82'],
        ['https://example.org?a b', 'https://example.org?a%20b'],
        ['https://example.org/\u202Efdp', 'https://example.org/%E2%80%AEfdp'],
    ])('%j opens as %s', (given, url) => {
        expect(pdfLinkOf(given)).toEqual({ url, kind: 'web', to: 'example.org' })
    })

    // The question names all who get the mail
    test.each([
        ['mailto:ada@example.org', 'mailto:ada@example.org'],
        ['mailto:ada@example.org?subject=Hello', 'mailto:ada@example.org?subject=Hello'],
        ['MAILTO:ada@example.org?Subject=a%20b', 'mailto:ada@example.org?subject=a%20b'],
        ['mailto:ada@example.org?subject=a ö', 'mailto:ada@example.org?subject=a%20%C3%B6'],
        [
            'mailto:ada@example.org?cc=eve@evil.example&bcc=eve@evil.example&to=eve@evil.example&subject=Hi&body=x',
            'mailto:ada@example.org?subject=Hi',
        ],
        ['mailto:ada@example.org?body=x', 'mailto:ada@example.org'],
        // A new line can start another header
        ['mailto:ada@example.org?subject=a%0d%0aBcc:eve@evil.example', 'mailto:ada@example.org'],
        // A mail app that decodes before it splits the fields would read one more of them
        ['mailto:ada@example.org?subject=a%26bcc=eve@evil.example', 'mailto:ada@example.org'],
    ])('%s writes a mail as %s', (given, url) => {
        expect(pdfLinkOf(given)).toEqual({ url, kind: 'mail', to: 'ada@example.org' })
    })

    test('of a mail names the domain with no dot at its end', () => {
        expect(pdfLinkOf('mailto:ada@example.org.')?.to).toBe('ada@example.org')
    })

    test.each([
        'tinycld://a/fruit',
        'javascript:alert(1)',
        'file:///etc/passwd',
        'data:text/html,x',
        'tel:+4712345678',
        'intent://x#Intent;end',
        '//example.org',
        '/a/fruit',
        'example.org',
        '',
        // A part before "@" looks like the host, and is not
        'https://bank.example@evil.example/',
        'https://evil.example\\@bank.example',
        'https://bank.example\\.evil.example',
        'https://example.org/a\\b',
        'https://exam%70le.org',
        'https://bаnk.example',
        'https://bücher.example/a',
        'https://example.org ',
        'https://example .org/',
        'https://example.org\n.evil.example',
        'https://example.org/a\u0000',
        'https://example.org/\uD800',
        ' https://example.org',
        'https://',
        'https://.',
        'https://../a',
        'https://...:8080',
        'mailto:ada@..',
        'mailto:',
        'mailto:?to=ada@example.org',
        'mailto:a%40b@example.org',
        'mailto:ada@example.org,eve@evil.example',
        'mailto:eve;ada@example.org',
        'mailto:ada @example.org',
    ])('%j does not open', url => {
        expect(pdfLinkOf(url)).toBeNull()
    })
})
