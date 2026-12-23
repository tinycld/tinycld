import {
    fileNameFromDisposition,
    mimeFromFilename,
    nameWithExtension,
} from '@tinycld/core/shared/lib/file-naming'
import { describe, expect, test } from 'vitest'

describe('fileNameFromDisposition', () => {
    test.each([
        ['attachment; filename="sample-document.pdf"', 'sample-document.pdf'],
        [
            'attachment; filename="caf-ltd.pdf"; filename*=UTF-8\'\'Caf%C3%A9%20Ltd.pdf',
            'Café Ltd.pdf',
        ],
        [
            'attachment; filename="document.xlsx"; filename*=UTF-8\'\'%E6%97%A5%E6%9C%AC.xlsx',
            '日本.xlsx',
        ],
        // `filename*` wins at each place, and the case of its charset does not matter
        ['attachment; filename*=utf-8\'\'%C3%A9.pdf; filename="e.pdf"', 'é.pdf'],
        ['attachment; filename=plain.pdf', 'plain.pdf'],
        ['attachment; filename="a \\"quoted\\" name.pdf"', 'a "quoted" name.pdf'],
        ['attachment; filename="  a.txt"', 'a.txt'],
        // With a `filename*` that nobody can decode, `filename` counts
        ['attachment; filename="x.pdf"; filename*=UTF-8\'\'%E6%97.pdf', 'x.pdf'],
        ['attachment; filename="x.pdf"; filename*=ISO-8859-1\'\'%E9.pdf', 'x.pdf'],
        ['attachment; filename="x.pdf"; filename*=UTF-8\'\'..%2Fy.pdf', 'x.pdf'],
        // A name that is not a path is cleaned
        ["attachment; filename*=UTF-8''a%0Ab.pdf", 'ab.pdf'],
        ["attachment; filename*=UTF-8''a%E2%80%8F.pdf%20", 'a.pdf'],
        [`attachment; filename="${'a'.repeat(300)}.pdf"`, `${'a'.repeat(251)}.pdf`],
    ])('%j gives %j', (header, name) => {
        expect(fileNameFromDisposition(header)).toBe(name)
    })

    test.each([
        [null],
        [''],
        ['attachment'],
        ['attachment; filename=""'],
        ['attachment; filename="../x.pdf"'],
        ['attachment; filename="a\\\\b.pdf"'],
        ['attachment; filename=".."'],
        ['attachment; filename="."'],
        ["attachment; filename*=UTF-8''..%2Fx.pdf"],
        ["attachment; filename*=UTF-8''.%E2%80%8F."],
    ])('%j has no name that can be used', header => {
        expect(fileNameFromDisposition(header)).toBeNull()
    })
})

test('the type comes from the extension, in any case', () => {
    expect(mimeFromFilename('A.PDF')).toBe('application/pdf')
    expect(mimeFromFilename('a.jpeg')).toBe('image/jpeg')
    for (const name of ['a', 'pdf', 'a.xyz', 'constructor', '']) {
        expect(mimeFromFilename(name), name).toBe('application/octet-stream')
    }
})

test('a name with no known extension gets the one of its type', () => {
    expect(nameWithExtension('Smith.Jones', 'application/pdf')).toBe('Smith.Jones.pdf')
    expect(nameWithExtension('a.dwg', 'image/png')).toBe('a.dwg.png')
    expect(nameWithExtension('Report', 'application/pdf')).toBe('Report.pdf')
    expect(nameWithExtension('Report v1.2', 'application/pdf')).toBe('Report v1.2.pdf')
    expect(nameWithExtension('Photo', 'image/jpeg')).toBe('Photo.jpg')
    expect(nameWithExtension('Notes', 'text/plain; charset=utf-8')).toBe('Notes.txt')
})

test('a name with a known extension stays, and also one of a type that is not known', () => {
    expect(nameWithExtension('a.PDF', 'application/pdf')).toBe('a.PDF')
    expect(nameWithExtension('a.md', 'text/plain')).toBe('a.md')
    expect(nameWithExtension('a.jpg', 'image/png')).toBe('a.jpg')
    expect(nameWithExtension('a.dwg', 'image/x-dwg')).toBe('a.dwg')
    expect(nameWithExtension('a', 'application/octet-stream')).toBe('a')
    expect(nameWithExtension('a', '')).toBe('a')
})
