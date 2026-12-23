import { acceptProblem } from '@tinycld/core/shared/internal/lib/web-forms/accept'
import { safeFileName } from '@tinycld/core/shared/internal/lib/web-forms/safe-file-name'
import { describe, expect, test } from 'vitest'

const UNKNOWN = 'application/octet-stream'
const problem = (accept: string[], claimed: string, found = UNKNOWN, name = 'a.bin') =>
    acceptProblem(accept, { name, claimed, found })

describe('the accept list of a file field', () => {
    test('takes each file when it is empty', () => {
        expect(problem([], 'x/y', 'text/html')).toBe(false)
    })

    test('reads a type of the bytes and never the claim', () => {
        expect(problem(['image/*'], 'image/png', 'image/png')).toBe(false)
        expect(problem(['image/*'], 'image/png', 'text/html')).toBe(true)
        expect(problem(['image/png'], 'image/png')).toBe(true)
        expect(problem(['text/plain'], 'text/plain', 'text/html')).toBe(true)
    })

    test('takes the claim of a type with no first bytes, when none was found', () => {
        expect(problem(['text/csv'], 'text/csv; charset=utf-8')).toBe(false)
        expect(problem(['text/*'], 'text/markdown')).toBe(false)
        expect(problem(['application/json'], 'application/json')).toBe(false)
        expect(problem(['application/xml'], 'application/xml')).toBe(false)
        expect(problem(['image/*'], 'text/plain')).toBe(true)
    })

    test('takes a claim of SVG when the bytes are XML or say nothing', () => {
        expect(problem(['image/svg+xml'], 'image/svg+xml')).toBe(false)
        expect(problem(['image/*'], 'image/svg+xml', 'text/xml')).toBe(false)
        expect(problem(['application/xml'], 'image/svg+xml', 'text/xml')).toBe(false)
        for (const found of ['text/html', 'image/png', 'application/zip']) {
            expect(problem(['image/svg+xml'], 'image/svg+xml', found), found).toBe(true)
        }
    })

    test('takes a claim of a document that is a zip when the bytes are a zip', () => {
        for (const claimed of [
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.oasis.opendocument.text',
            'application/epub+zip',
        ]) {
            expect(problem([claimed], claimed, 'application/zip'), claimed).toBe(false)
            expect(problem([claimed], claimed, 'application/pdf'), claimed).toBe(true)
            expect(problem([claimed], claimed), claimed).toBe(true)
            expect(problem(['image/*'], claimed, 'application/zip'), claimed).toBe(true)
        }
        expect(problem(['image/*'], 'image/png', 'application/zip')).toBe(true)
        expect(problem(['image/png'], 'image/png', 'application/zip')).toBe(true)
    })

    test('knows the second name of a type', () => {
        expect(problem(['application/xml'], 'application/xml', 'text/xml')).toBe(false)
        expect(problem(['image/heic'], 'image/heic', 'image/heif')).toBe(false)
        expect(problem(['audio/wav'], 'audio/wav', 'audio/x-wav')).toBe(false)
    })

    test('reads an extension from the name, in any case', () => {
        expect(problem(['.docx'], 'x/y', 'application/zip', 'CV.DOCX')).toBe(false)
        expect(problem(['.docx'], 'x/y', 'application/zip', 'cv.zip')).toBe(true)
    })
})

describe('the name of a file of a visitor', () => {
    test('has no path and no control character', () => {
        expect(safeFileName('../../etc/passwd')).toBe('passwd')
        expect(safeFileName('c:\\temp\\a.txt')).toBe('a.txt')
        expect(safeFileName('a\u0000b\r\n\u0085.txt')).toBe('ab.txt')
        for (const none of ['', '  ', '.', '..', 'a/']) expect(safeFileName(none)).toBe('file')
    })

    test('has at most 255 bytes, on a character boundary, with its extension', () => {
        expect(safeFileName(`${'a'.repeat(251)}.pdf`)).toBe(`${'a'.repeat(251)}.pdf`)
        expect(safeFileName(`${'a'.repeat(252)}.pdf`)).toBe(`${'a'.repeat(251)}.pdf`)
        expect(safeFileName(`${'é'.repeat(200)}.pdf`)).toBe(`${'é'.repeat(125)}.pdf`)
        // An extension of more than 16 bytes is no extension
        expect(safeFileName(`a.${'b'.repeat(300)}`)).toBe(`a.${'b'.repeat(253)}`)
    })
})
