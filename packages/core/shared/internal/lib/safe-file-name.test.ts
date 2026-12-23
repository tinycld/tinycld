import { namesOneFile, safeFileName } from '@tinycld/core/shared/internal/lib/safe-file-name'
import { expect, test } from 'vitest'

test('a name has no path and no control character', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('c:\\temp\\a.txt')).toBe('a.txt')
    expect(safeFileName('a\u0000b\r\n\u0085.txt')).toBe('ab.txt')
    for (const none of ['', '  ', '.', '..', 'a/']) expect(safeFileName(none)).toBe('file')
})

test('a name has no half of a surrogate pair, and no character that changes its direction', () => {
    expect(safeFileName('a\ud800b.txt')).toBe('ab.txt')
    expect(safeFileName('invoice\u202efdp.exe')).toBe('invoicefdp.exe')
    expect(safeFileName('👩‍💻 日本.txt')).toBe('👩‍💻 日本.txt')
})

test('a name has at most 255 bytes, on a character boundary, with its extension', () => {
    expect(safeFileName(`${'a'.repeat(251)}.pdf`)).toBe(`${'a'.repeat(251)}.pdf`)
    expect(safeFileName(`${'a'.repeat(252)}.pdf`)).toBe(`${'a'.repeat(251)}.pdf`)
    expect(safeFileName(`${'é'.repeat(200)}.pdf`)).toBe(`${'é'.repeat(125)}.pdf`)
    // An extension of more than 16 characters is no extension
    expect(safeFileName(`a.${'b'.repeat(300)}`)).toBe(`a.${'b'.repeat(253)}`)
})

test('a name that is safe stays as it is, and a clean name stays clean', () => {
    for (const name of ['a.pdf', 'a "quoted" name.pdf', '.env', '100% #1?.pdf']) {
        expect(safeFileName(name)).toBe(name)
    }
    const spaceAtTheCut = `${'a'.repeat(254)} ${'b'.repeat(20)}`
    for (const name of ['', '../a', 'a\nb', ' a.pdf', 'a'.repeat(256), spaceAtTheCut]) {
        const clean = safeFileName(name)
        expect(clean).not.toBe(name)
        expect(safeFileName(clean)).toBe(clean)
    }
})

test('a path, a dot name and an empty name do not name one file', () => {
    for (const name of ['', ' ', '.', '..', ' .. ', '.\u200f.', '\u0000', '../a', 'a/b', 'a\\b']) {
        expect(namesOneFile(name), JSON.stringify(name)).toBe(false)
    }
    for (const name of ['a.pdf', ' a.pdf', 'a\nb', '.env', 'a'.repeat(256), 'a\u200f']) {
        expect(namesOneFile(name), JSON.stringify(name)).toBe(true)
    }
})
