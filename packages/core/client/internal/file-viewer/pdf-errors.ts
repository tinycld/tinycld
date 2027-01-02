export type PdfProblem = 'password' | 'broken' | 'other'

// The library gives no code, only the text of iOS or of Android
const PASSWORD = /^Password required or incorrect password/
const BROKEN =
    /^Load pdf failed\.|File not in PDF format or corrupted|Page not found or content error/

/** The text itself never goes to the screen: it can have a path of the device. */
export function pdfProblemOf(error: unknown): PdfProblem {
    const text = error instanceof Error ? error.message : ''
    if (PASSWORD.test(text)) return 'password'
    return BROKEN.test(text) ? 'broken' : 'other'
}
