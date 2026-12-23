import { contentDisposition } from '@tinycld/core/server/internal/sharing/content-disposition'
import { describe, expect, test } from 'vitest'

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
    ['only spaces', '   ', 'file'],
    ['only spaces that are not ASCII', '\u00a0\u3000', 'file'],
    ['more spaces than the limit', ' '.repeat(300), 'file'],
    ['spaces at its start', '  a.txt', '  a.txt'],
])('a name with %s cannot change the header', (_case, name, expected) => {
    const header = contentDisposition('attachment', name)
    expect(header).toMatch(SAFE)
    expect(nameIn(header)).toBe(expected)
})

describe('a long name', () => {
    const nameOf = (name: string) => nameIn(contentDisposition('attachment', name))

    test('of 255 bytes stays', () => {
        const name = `${'a'.repeat(251)}.pdf`
        expect(nameOf(name)).toBe(name)
    })

    test('is cut to 255 bytes, and keeps its extension', () => {
        expect(nameOf(`${'a'.repeat(252)}.pdf`)).toBe(`${'a'.repeat(251)}.pdf`)
        expect(nameOf('a'.repeat(5000))).toBe('a'.repeat(255))
    })

    test('is cut between two characters', () => {
        // 2, 3 and 4 bytes for each character: 251 bytes are free before `.pdf`
        expect(nameOf(`${'é'.repeat(200)}.pdf`)).toBe(`${'é'.repeat(125)}.pdf`)
        expect(nameOf(`${'漢'.repeat(200)}.pdf`)).toBe(`${'漢'.repeat(83)}.pdf`)
        expect(nameOf(`${'😀'.repeat(200)}.pdf`)).toBe(`${'😀'.repeat(62)}.pdf`)
    })

    test('has no extension when the text after its last dot is long', () => {
        expect(nameOf(`a.${'b'.repeat(400)}`)).toBe(`a.${'b'.repeat(253)}`)
    })
})
