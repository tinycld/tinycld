import type { FocusPosition } from '@tinycld/core/client/lib/editor/rich/webview/host-commands'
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
    opener: () => { isFocused: () => boolean; focus: () => void; blur: () => void } | null
    /** The last two are what the app thinks. The device can be ahead of it. */
    isInputFocused: () => boolean
    isKeyboardVisible: () => boolean
}

interface WebViewOfPage {
    postMessage: (data: string) => void
    requestFocus: () => void
}

/** The web view as the pool uses it. */
export function pageViewOf(view: WebViewOfPage, keyboard: KeyboardOfDevice): PageView {
    function openKeyboard(position: FocusPosition) {
        const opener = keyboard.opener()
        if (position !== 'keep') {
            // A new edit. With an old value of the keyboard, the page would take the focus and no keyboard would open.
            // React Native ignores the focus of an input that it thinks has it.
            if (opener?.isFocused()) opener.blur()
            opener?.focus()
            return
        }
        // The user can be typing. The input would cut the word off from the keyboard, and would get some of the keys. But
        // an input that goes away with the focus, as the one of a dialog, closes the keyboard.
        if (keyboard.isInputFocused() || !keyboard.isKeyboardVisible()) opener?.focus()
    }

    return {
        postMessage: data => view.postMessage(data),
        requestFocus(position) {
            openKeyboard(position)
            view.requestFocus()
        },
    }
}
