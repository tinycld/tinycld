import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { log } from '@tinycld/core/client/lib/logger'

/** True when `printHtml` works on this platform. Hide the button when it does not. */
export const canPrintHtml: boolean = true

/** After it, the page prints with what it has: the load stops, and a picture that did not come is missing. */
const LOAD_LIMIT_MS = 15_000

/**
 * For a browser that does not tell the end of the print. It is long, because some browsers go on at once while the dialog
 * is open, and the page would then be gone.
 */
const PRINT_LIMIT_MS = 5 * 60 * 1000

let endLast = () => {}

/**
 * Opens the print dialog of the browser with `page`, which `renderPrintEnvelope` makes. It resolves when the dialog
 * closes: a browser does not tell if the user printed. A second call ends the first one. When the browser
 * opens no dialog, it does not tell, and the promise resolves after some minutes.
 */
export async function printHtml(page: string): Promise<void> {
    endLast()
    const frame = hiddenFrame(page)
    const focused = document.activeElement
    let end = () => {}
    const ended = new Promise<void>(resolve => {
        end = resolve
    })
    endLast = end
    let isEnded = false
    void ended.then(() => {
        isEnded = true
    })

    const loaded = new Promise<void>(resolve => frame.addEventListener('load', () => resolve()))
    document.body.append(frame)
    let restoreTitle = () => {}
    const limit = setTimeout(end, LOAD_LIMIT_MS + PRINT_LIMIT_MS)
    try {
        await Promise.race([ended, contentLoaded(frame, loaded)])
        const view = frame.contentWindow
        if (isEnded || view === null) return
        // After the event: the browser still works with the frame while the event runs
        view.addEventListener('afterprint', () => setTimeout(end))
        // For the language of the hyphens and the quotes
        view.document.documentElement.lang ||= document.documentElement.lang
        restoreTitle = showTitle(view.document.title)
        view.print()
        await ended
    } finally {
        clearTimeout(limit)
        restoreTitle()
        frame.remove()
        if (document.activeElement === document.body && focused instanceof HTMLElement) {
            focused.focus({ preventScroll: true })
        }
    }
}

/**
 * The page has the text of other users. The frame has the origin of the app, so that the app can print it, and so it must
 * never get `allow-scripts`.
 */
function hiddenFrame(page: string): HTMLIFrameElement {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    // Not `display: none`, which prints an empty page in some browsers
    Object.assign(frame.style, {
        position: 'fixed',
        width: '0',
        height: '0',
        border: '0',
        visibility: 'hidden',
    })
    frame.srcdoc = page
    return frame
}

/** The load of the frame waits for its pictures, but not for the lazy ones and the fonts. */
async function contentLoaded(frame: HTMLIFrameElement, loaded: Promise<void>): Promise<void> {
    const load = async () => {
        await loaded
        const page = frame.contentDocument
        if (page === null) return
        const pictures = [...page.images].map(picture => {
            picture.loading = 'eager'
            return picture.decode().catch(() => {})
        })
        await Promise.all([page.fonts.ready, ...pictures])
    }
    try {
        await inTime(load(), LOAD_LIMIT_MS, () => new Error('The page did not load in time'))
    } catch (error) {
        // Null when the print ended in the meantime
        const view = frame.contentWindow
        if (view === null) return
        log.warn('core.print', error instanceof Error ? error.message : String(error))
        // A browser keeps the print of a page that still loads until the end of the load, which can never come
        view.stop()
    }
}

/** Some browsers name the file of a PDF after the page of the app, and not after the frame. */
function showTitle(title: string): () => void {
    const before = document.title
    if (title === '') return () => {}
    document.title = title
    return () => {
        // The app can have another title in the meantime
        if (document.title === title) document.title = before
    }
}
