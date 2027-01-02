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

    test('of a mail names the address', () => {
        const url = 'mailto:ada@example.org?subject=Hello'
        expect(pdfLinkOf(url)).toEqual({ url, kind: 'mail', to: 'ada@example.org' })
    })

    test.each([
        'tinycld://a/drive',
        'javascript:alert(1)',
        'file:///etc/passwd',
        'data:text/html,x',
        'tel:+4712345678',
        'intent://x#Intent;end',
        '//example.org',
        '/a/drive',
        'example.org',
        '',
        // A part before "@" looks like the host, and is not
        'https://bank.example@evil.example/',
        'https://evil.example\\@bank.example',
        'https://bank.example\\.evil.example',
        'https://exam%70le.org',
        'https://bаnk.example',
        'https://example.org/a b',
        'https://example.org\n.evil.example',
        ' https://example.org',
        'https://',
        'mailto:',
        'mailto:?to=ada@example.org',
        'mailto:a%40b@example.org',
    ])('%j does not open', url => {
        expect(pdfLinkOf(url)).toBeNull()
    })
})
