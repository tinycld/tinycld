import {
    escapeHtml,
    NO_DNS_PREFETCH,
    styleText,
    withoutPageTags,
} from '@tinycld/core/shared/internal/lib/html-document'

/** The fragment has the text of other users, so no script runs, and nothing loads from another server. */
const POLICY = [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "base-uri 'none'",
    "form-action 'none'",
].join('; ')

/**
 * The page that `printHtml` prints: a fragment of HTML that the server made, with the print CSS of the package. It adds no
 * header and no margin, so the CSS decides on the full page. `title` is the name of the document: a browser gives it to
 * the file when the user saves a PDF.
 */
export function renderPrintEnvelope(fragment: string, css: string, title: string): string {
    return [
        '<!doctype html>',
        '<html>',
        '<head>',
        '<meta charset="utf-8">',
        `<meta http-equiv="Content-Security-Policy" content="${POLICY}">`,
        NO_DNS_PREFETCH,
        `<title>${escapeHtml(title)}</title>`,
        '<style>',
        styleText(css),
        '</style>',
        '</head>',
        '<body>',
        withoutPageTags(fragment),
        '</body>',
        '</html>',
    ].join('\n')
}
