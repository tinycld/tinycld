import type { FocusPosition } from '@tinycld/core/client/lib/editor/rich/webview/host-commands'
import type { FocusInput } from './focus-input'

/** A web view that moved takes the focus only after this time (G22 in FERROBASE-GAPS.md). */
export const SETTLE_MS = 50

/**
 * The hidden input stays for this time after the page lost the focus, and after the page was given it. The next place of
 * a page that moves can come in this time.
 */
export const HOLD_MS = 500

interface PageFocusOptions {
    input: Pick<FocusInput, 'want' | 'isReady' | 'subscribe'>
    /** The place of the editor in the window, or null when it cannot be measured. */
    place: () => Promise<{ x: number; y: number } | null>
    /**
     * The web view takes the focus of the app, and the page then puts the caret in the text. `isFirst` until the page
     * had the focus in this edit. After that, the user can be typing.
     */
    give: (position: FocusPosition, isFirst: boolean) => void
}

/**
 * The focus of a page. A web view that moves to another place on the screen loses the focus, and what the user types then
 * goes nowhere. So a request waits until the page has a place for some time, and a page that had the focus before a move
 * gets it back.
 */
export function createPageFocus({ input, place, give }: PageFocusOptions) {
    let wanted: FocusPosition | null = null
    let requests = 0
    // The page got the focus, and it did not say yet that it has it
    let isGiven = false
    let isFocused = false
    let hadFocus = false
    let isFirst = true
    // This edit gave the focus. A page can keep the focus of the last edit, and it says so before that.
    let wasGiven = false
    let places = 0
    let isMoving = false
    let isSettled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let isWritable = false
    let endInput: (() => void) | null = null
    let holdTimer: ReturnType<typeof setTimeout> | undefined

    function dropInput() {
        clearTimeout(holdTimer)
        holdTimer = undefined
        const end = endInput
        endInput = null
        end?.()
    }

    function updateInput() {
        if (!isWritable) {
            dropInput()
        } else if (places > 0 && (wanted !== null || isFocused)) {
            clearTimeout(holdTimer)
            holdTimer = undefined
            endInput ??= input.want()
        } else if (endInput) {
            holdTimer ??= setTimeout(dropInput, HOLD_MS)
        }
    }

    function giveNow(position: FocusPosition) {
        // A page that has the focus already says nothing about it, so nothing would end the wait
        isGiven = !isFocused
        give(position, isFirst)
        wasGiven = true
        if (isFocused) isFirst = false
    }

    async function run() {
        // The hidden input opens the keyboard, so the device must let it take the focus first
        if (wanted === null || !isSettled || !input.isReady()) return
        const position = wanted
        wanted = null
        updateInput()
        if (typeof position === 'string') {
            giveNow(position)
            return
        }
        // The app knows where the user pressed in the window, and the page knows only its own coordinates
        const request = requests
        const origin = await place()
        if (request !== requests) return
        if (isSettled && input.isReady()) {
            giveNow(origin ? { x: position.x - origin.x, y: position.y - origin.y } : 'end')
            return
        }
        // The editor moved again in the meantime
        wanted = position
        updateInput()
    }

    function settle() {
        isSettled = false
        clearTimeout(timer)
        timer = setTimeout(() => {
            isSettled = true
            if (hadFocus) wanted ??= 'keep'
            hadFocus = false
            updateInput()
            void run()
        }, SETTLE_MS)
    }

    return {
        focus(position: FocusPosition) {
            wanted = position
            requests += 1
            updateInput()
            void run()
        },
        /** The page has a place on the screen. Returns the end of that. */
        show() {
            places += 1
            isMoving = true
            updateInput()
            settle()
            return () => {
                places -= 1
                // The next place can come before the last one goes
                hadFocus ||= isFocused || isGiven
                updateInput()
                if (places > 0) return
                isSettled = false
                clearTimeout(timer)
            }
        },
        /**
         * The web view got the size of its place. The first time is the end of the native move. On a slow device it comes
         * after the page got the focus, and Android then takes the focus away.
         */
        noteLayout() {
            if (places === 0 || !isMoving) return
            isMoving = false
            hadFocus ||= isFocused || isGiven
            settle()
        },
        /** What the page says. */
        note(next: boolean) {
            isFocused = next
            updateInput()
            if (!next) return
            isGiven = false
            if (wasGiven) isFirst = false
        },
        /** Another edit begins: it asks for the focus itself. */
        reset() {
            wanted = null
            requests += 1
            isGiven = false
            isFocused = false
            hadFocus = false
            isFirst = true
            wasGiven = false
            updateInput()
        },
        /** False at the end of an edit: the hidden input then goes at once, and the keyboard closes. */
        setWritable(next: boolean) {
            isWritable = next
            updateInput()
        },
        /** Follows the hidden input. Returns the end of that. */
        watchInput: () => input.subscribe(() => void run()),
    }
}
