import type { FocusPosition } from '@tinycld/core/client/lib/editor/rich/webview/host-commands'

/** A web view that moved takes the focus only after this time (G22 in FERROBASE-GAPS.md). */
export const SETTLE_MS = 50

interface PageFocusOptions {
    /** The place of the editor in the window, or null when it cannot be measured. */
    place: () => Promise<{ x: number; y: number } | null>
    /** The web view takes the focus of the app, and the page then puts the caret in the text. */
    give: (position: FocusPosition) => void
}

/**
 * The focus of a page. A web view that moves to another place on the screen loses the focus, and what the user types then
 * goes nowhere. So a request waits until the page has a place for some time, and a page that had the focus before a move
 * gets it back.
 */
export function createPageFocus({ place, give }: PageFocusOptions) {
    let wanted: FocusPosition | null = null
    let requests = 0
    let isFocused = false
    let hadFocus = false
    let places = 0
    let isSettled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function run() {
        if (wanted === null || !isSettled) return
        const position = wanted
        wanted = null
        if (typeof position === 'string') {
            give(position)
            return
        }
        // The app knows where the user pressed in the window, and the page knows only its own coordinates
        const request = requests
        const origin = await place()
        if (request !== requests) return
        // The editor moved again in the meantime
        if (!isSettled) wanted = position
        else give(origin ? { x: position.x - origin.x, y: position.y - origin.y } : 'end')
    }

    return {
        focus(position: FocusPosition) {
            wanted = position
            requests += 1
            void run()
        },
        /** The page has a place on the screen. Returns the end of that. */
        show() {
            places += 1
            isSettled = false
            clearTimeout(timer)
            timer = setTimeout(() => {
                isSettled = true
                if (hadFocus) wanted ??= 'keep'
                hadFocus = false
                void run()
            }, SETTLE_MS)
            return () => {
                places -= 1
                // The next place can come before the last one goes
                hadFocus ||= isFocused
                if (places > 0) return
                isSettled = false
                clearTimeout(timer)
            }
        },
        /** What the page says. */
        note(next: boolean) {
            isFocused = next
        },
        /** Another edit begins: it asks for the focus itself. */
        reset() {
            wanted = null
            requests += 1
            isFocused = false
            hadFocus = false
        },
    }
}
