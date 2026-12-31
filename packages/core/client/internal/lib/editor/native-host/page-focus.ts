import type { FocusPosition } from '@tinycld/core/client/lib/editor/rich/webview/host-commands'
import type { FocusInput } from './focus-input'

/** A web view that moved takes the focus only after this time (G22 in FERROBASE-GAPS.md). */
export const SETTLE_MS = 50

interface PageFocusOptions {
    input: Pick<
        FocusInput,
        | 'want'
        | 'isReady'
        | 'subscribe'
        | 'onBlur'
        | 'otherFocused'
        | 'endPresses'
        | 'hasWindow'
        | 'onWindowBack'
        | 'takeEarly'
    >
    /** The place of the editor in the window, or null when it cannot be measured. */
    place: () => Promise<{ x: number; y: number } | null>
    /**
     * The web view takes the focus of the app, and the page then puts the caret in the text. `isFirst` until the page
     * had the focus in this edit. After that, the user can be typing. But the keyboard can close with an input that had
     * the focus at the request, so that one counts as a first one too. The page answers each one with its state, also when
     * the state is the same: the wait for the page ends only then.
     */
    give: (position: FocusPosition, isFirst: boolean) => void
    /** What the user typed before the page had the focus. It comes after `give`. */
    giveEarly: (text: string) => void
}

/**
 * The focus of a page. A web view that moves to another place on the screen loses the focus, and what the user types then
 * goes nowhere. So a request waits until the page has a place for some time, and a page that had the focus before a move
 * gets it back.
 *
 * The hidden input is wanted from the first request to the end of the focus, with no gap. Each reason for it ends by an
 * event and not by a time: a slow device needs longer than each time that we could choose.
 */
export function createPageFocus({ input, place, give, giveEarly }: PageFocusOptions) {
    let wanted: FocusPosition | null = null
    let requests = 0
    /** The request that waits for the place of the editor. */
    let measured: number | null = null
    // The page got the focus, and it did not say yet that it has it
    let isGiven = false
    let isFocused = false
    // A move began with the focus. The next place gives it back.
    let hadFocus = false
    // The edit before had the focus, and this one did not ask for it yet
    let isHandedOver = false
    let isFirst = true
    // This edit gave the focus. A page can keep the focus of the last edit, and it says so before that.
    let wasGiven = false
    // An input of the app had the focus at the last request
    let isFromInput = false
    let inputAtRequest: object | null = null
    // The last focus was given while the window of a menu had the focus
    let isGivenBehindWindow = false
    let places = 0
    let isMoving = false
    let isSettled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let isWritable = false
    let endInput: (() => void) | null = null
    let isUpdating = false

    const isHeld = () => isHandedOver || hadFocus || isGiven || measured === requests

    const isNeeded = () =>
        isWritable && (isHeld() || (places > 0 && (wanted !== null || isFocused)))

    function updateInput() {
        // `want` and its end tell `run`, which can come back here before `endInput` has its new value
        if (isUpdating) return
        isUpdating = true
        while (isNeeded() !== (endInput !== null)) {
            const end = endInput
            endInput = end ? null : input.want()
            end?.()
        }
        isUpdating = false
    }

    function endHold() {
        isHandedOver = false
        hadFocus = false
        isGiven = false
        measured = null
        isGivenBehindWindow = false
        updateInput()
    }

    /**
     * Android ignores an input that asks for the keyboard while the window of the app does not have the focus, and the kit
     * does not ask again for the hidden input (`keyboard-after-window.ts`). So the page gets the focus a second time, as a
     * first one. It does not wait for the window: an editor can be in a popover, which is the other window itself.
     */
    function giveAgain() {
        if (!isGivenBehindWindow) return
        isGivenBehindWindow = false
        if (!isWritable || places === 0) return
        isFirst = true
        wanted ??= 'keep'
        updateInput()
        void run()
    }

    function giveNow(position: FocusPosition) {
        const other = input.otherFocused()
        // The user went to that input while the request waited
        if (other && other !== inputAtRequest) {
            endHold()
            input.endPresses()
            return
        }
        isGiven = true
        isHandedOver = false
        measured = null
        isGivenBehindWindow = !input.hasWindow()
        give(position, isFirst || isFromInput)
        isFromInput = false
        wasGiven = true
        if (isFocused) isFirst = false
        updateInput()
    }

    async function run() {
        // The hidden input opens the keyboard, so the device must let it take the focus first
        if (wanted === null || !isSettled || !input.isReady()) return
        const position = wanted
        wanted = null
        if (typeof position === 'string') {
            giveNow(position)
            return
        }
        // The app knows where the user pressed in the window, and the page knows only its own coordinates
        const request = requests
        measured = request
        const origin = await place()
        if (request !== requests) return
        measured = null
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

    /** The hidden input lost the focus. When the page did not get it from us, the user went to another input. */
    function noteInputBlur() {
        // The focus of the page can be known before the blur that came with it
        const text = isGiven || isFocused ? input.takeEarly() : ''
        if (text) giveEarly(text)
        if (wanted === null && measured === null && !isGiven) endHold()
    }

    /** `hasInput`: an input of the app, as the one of a dialog, has the focus now. */
    function focus(position: FocusPosition, hasInput = false) {
        wanted = position
        isFromInput = hasInput
        inputAtRequest = input.otherFocused()
        requests += 1
        updateInput()
        void run()
    }

    return {
        focus,
        /**
         * The app changed the text. A menu takes the focus from the page, and nobody gives it back. A page that has the
         * focus or waits for it keeps what it has, with the caret of that request. `isFromDialog`: the page can still say
         * that it has the focus which the dialog took.
         */
        focusAfterCommand({
            hasInput,
            isFromDialog,
        }: {
            hasInput: boolean
            isFromDialog: boolean
        }) {
            // The edit can end while the menu is open
            if (!isWritable) return
            if (isFromDialog || !(isNeeded() || wanted !== null)) focus('keep', hasInput)
        },
        /**
         * The page has a place on the screen. Returns the end of that. Call both in the commit that moves the page: the
         * page says only after it that it lost the focus.
         */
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
        /** What the page says. With no move, a page that lost the focus lost it to another input or to another screen. */
        note(next: boolean) {
            isFocused = next
            if (next) {
                isGiven = false
                if (wasGiven) isFirst = false
            }
            updateInput()
        },
        /** Another edit begins: it asks for the focus itself. */
        reset() {
            // Each edit asks for the focus when its editor is there, also a reply box that opens by itself
            const isHandover = endInput !== null
            wanted = null
            requests += 1
            isFocused = false
            isFirst = true
            wasGiven = false
            isFromInput = false
            hadFocus = false
            isGiven = false
            measured = null
            isHandedOver = isHandover
            isGivenBehindWindow = false
            updateInput()
        },
        /** The page is gone, or the app is in the background. Nothing says then that the wait is over. */
        endHold,
        /** False at the end of an edit: the hidden input then goes at once, and the keyboard closes. */
        setWritable(next: boolean) {
            const isEnd = isWritable && !next
            isWritable = next
            if (isEnd) {
                // Else the page gets the focus later, when another editor enables the hidden input
                wanted = null
                requests += 1
            }
            if (next) updateInput()
            else endHold()
        },
        /** Follows the hidden input. Returns the end of that. */
        watchInput() {
            const ends = [
                input.subscribe(() => void run()),
                input.onBlur(noteInputBlur),
                input.onWindowBack(giveAgain),
            ]
            return () => {
                for (const end of ends) end()
            }
        },
    }
}
