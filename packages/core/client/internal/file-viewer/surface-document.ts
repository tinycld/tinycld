import {
    NO_DNS_PREFETCH,
    styleText,
    withoutPageTags,
} from '@tinycld/core/shared/internal/lib/html-document'

/** `public/html-surface.js`: it tells the height, a pressed link and a blocked image to the app. */
const SCRIPT = '/html-surface.js'

/**
 * The document is light on a light sheet, also when the app is dark: a package that knows nothing of the dark mode gives
 * dark text. CSS with a `color-scheme` of its own wins. A `height` in percent would follow the height of the frame, which
 * follows the document. The surface is the place of the parts with an absolute place, so that the script sees them.
 */
const BASE_CSS = `
:root { color-scheme: light; background: Canvas; color: CanvasText }
html, body { height: auto !important }
body { margin: 0 }
#surface { position: relative; overflow-x: auto }
`

interface SurfaceDocument {
    html: string
    css: string
    /** The origin of the server, for its script and its images. */
    origin: string
    lang?: string
    /**
     * With a number, the script loads the pictures of `data-surface-src`, at most so many at one time: from 1 to 16, and
     * 16 for a number that is not finite.
     */
    imagesAtOnce?: number
}

const MOST_IMAGES_AT_ONCE = 16

const limitOf = (atOnce: number) =>
    Number.isFinite(atOnce)
        ? Math.min(MOST_IMAGES_AT_ONCE, Math.max(1, Math.floor(atOnce)))
        : MOST_IMAGES_AT_ONCE

/**
 * The page of `HtmlSurface` around a fragment of HTML that the server made. The fragment has the text of other users, so
 * it counts as hostile. Only the script with the nonce runs, and the fragment cannot know the nonce. Images come only from
 * our server and from the document itself: another server would see who reads the document, and when.
 *
 * Our own parts are all before the fragment, because an open comment or an open `<textarea>` swallows what comes after it.
 *
 * `key` is the nonce. The script puts it in each message, so a message with it is not from another page.
 */
export function surfaceDocument(document: SurfaceDocument) {
    const { html, css, origin, lang = '', imagesAtOnce } = document
    const atOnce =
        imagesAtOnce === undefined ? '' : ` data-images-at-once="${limitOf(imagesAtOnce)}"`
    const nonce = newNonce()
    const policy = policyParts(origin, [nonce]).join('; ')
    const page = [
        `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">`,
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
        NO_DNS_PREFETCH,
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        // Only the first `<base>` counts. The target: the sandbox opens no window, so a link that the script does not see
        // does nothing, and does not take the place of the document.
        `<base href="${origin}/" target="_blank">`,
        `<style>${BASE_CSS}</style><style>${styleText(css)}</style>`,
        `<script${atOnce} nonce="${nonce}" src="${origin}${SCRIPT}"></script>`,
        `</head><body><div id="surface">${withoutPageTags(html)}</div></body></html>`,
    ].join('\n')
    return { page, key: nonce }
}

/** What a document can load, and which scripts run. A page around it must permit the same: a frame gets its policy too. */
export const policyParts = (origin: string, nonces: string[]) => [
    "default-src 'none'",
    `script-src ${nonces.map(nonce => `'nonce-${nonce}'`).join(' ')}`,
    "style-src 'unsafe-inline'",
    // Not `'self'`: the frame has no origin of its own, so that would permit nothing
    `img-src ${origin} data: blob:`,
    `font-src ${origin} data:`,
    `base-uri ${origin}`,
    "form-action 'none'",
]

export function newNonce(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}
