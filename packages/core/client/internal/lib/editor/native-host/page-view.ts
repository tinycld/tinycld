import type { PageView } from './page-pool'

interface Size {
    width: number
    height: number
}

/** The size of a page with no place. With a real size, because a page with no size does not start. */
export const PARKED: Size = { width: 320, height: 200 }

/** False for the layout outside the screen. The first other one is the end of the move to a place. */
export const isPlaced = ({ width, height }: Size) =>
    width !== PARKED.width || height !== PARKED.height

interface KeyboardOfDevice {
    /**
     * An input that opens the keyboard of Android. For a page, Android opens it only after the user pressed in that page
     * one time, and the first press is on the read view. It stays open when the focus goes on to the page. Null on iOS.
     */
    opener: () => { focus: () => void } | null
    isInputFocused: () => boolean
    isKeyboardVisible: () => boolean
}

/** The web view as the pool uses it. */
export function pageViewOf(view: PageView, keyboard: KeyboardOfDevice): PageView {
    return {
        postMessage: data => view.postMessage(data),
        requestFocus() {
            // An input that goes away with the focus, as the one of a dialog, closes the keyboard
            if (keyboard.isInputFocused() || !keyboard.isKeyboardVisible()) {
                keyboard.opener()?.focus()
            }
            view.requestFocus()
        },
    }
}
