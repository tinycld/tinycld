import { pdfProblemOf } from '@tinycld/core/client/internal/file-viewer/pdf-errors'
import { describe, expect, test } from 'vitest'

// The library tells a failure only by its text
describe('a failure of the PDF library on a device', () => {
    test('of a password that is missing or wrong', () => {
        expect(pdfProblemOf(new Error('Password required or incorrect password.'))).toBe('password')
    })

    test.each([
        'Load pdf failed. path=/var/mobile/Containers/Data/x.pdf',
        'cannot create document: File not in PDF format or corrupted.',
        'Page not found or content error.',
    ])('of a broken file: %s', message => {
        expect(pdfProblemOf(new Error(message))).toBe('broken')
    })

    test.each([
        new Error('Unsupported security scheme.'),
        new Error('ENOENT: /secret/path'),
        'a text with no error',
        undefined,
    ])('that the app does not know: %s', error => {
        expect(pdfProblemOf(error)).toBe('other')
    })
})
