import { contentDisposition } from '@tinycld/core/server/internal/sharing/content-disposition'
import { expect, test } from 'vitest'

/** One quoted text with no character that ends it, and one encoded text of `attr-char`: no name can add a parameter. */
const SAFE =
    /^(inline|attachment); filename="[A-Za-z0-9 ._-]+"; filename\*=UTF-8''(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+$/

function nameIn(header: string): string {
    return decodeURIComponent(header.split("UTF-8''")[1] ?? '')
}

test('has the name two times: as ASCII, and in full', () => {
    expect(contentDisposition('attachment', 'Report 1.pdf')).toBe(
        'attachment; filename="Report 1.pdf"; filename*=UTF-8\'\'Report%201.pdf'
    )
    expect(contentDisposition('inline', 'Übersicht.pdf')).toBe(
        'inline; filename="_bersicht.pdf"; filename*=UTF-8\'\'%C3%9Cbersicht.pdf'
    )
})

test.each([
    ['a quote', 'a"; filename="evil.html', 'a"; filename="evil.html'],
    ['a backslash and a slash', '..\\..\\a/b.txt', '.._.._a_b.txt'],
    ['a line end', 'a\r\nSet-Cookie: b=1\r\n\r\n<p>', 'aSet-Cookie: b=1<p>'],
    ['other control characters', 'a\u0000b\u001b\u007fc\u0085.txt', 'abc.txt'],
    ['separators of lines', 'a\u2028b\u2029.txt', 'a\u2028b\u2029.txt'],
    ['a text that changes the direction', 'invoice\u202efdp.exe', 'invoicefdp.exe'],
    ['half a surrogate pair', 'a\ud800b.txt', 'ab.txt'],
    ['an emoji of parts', '👩‍💻.txt', '👩‍💻.txt'],
    ['the characters of the encoding', "100%41 'it'(1)*!.txt", "100%41 'it'(1)*!.txt"],
    ['only refused characters', '\r\n', 'file'],
])('a name with %s cannot change the header', (_case, name, expected) => {
    const header = contentDisposition('attachment', name)
    expect(header).toMatch(SAFE)
    expect(nameIn(header)).toBe(expected)
})
