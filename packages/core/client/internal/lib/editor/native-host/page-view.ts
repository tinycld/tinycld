import type { PageView } from './page-pool'

interface Size {
    width: number
    height: number
}

/** The size of a page with no place. With a real size, because a page with no size does not start. */
export const PARKED: Size = { width: 320, height: 200 }

/**
 * False for the layout outside the screen, and for the one with no size of an editor that waits and is not drawn. The
 * first other one is the end of the move to a place.
 */
export const isPlaced = ({ width, height }: Size) =>
    width > 0 && height > 0 && (width !== PARKED.width || height !== PARKED.height)

/**
 * The hidden input of Android. It opens the keyboard for a page. It also takes the focus, and the keys, when a page that
 * has the focus leaves its place: Android then gives the focus to the first view that can take it, and without this input
 * the keys go into another field, or press a button (G22 in FERROBASE-GAPS.md).
 *
 * `editable` and not `focusable`, which an input of React Native ignores on Android. Android takes the focus away from an
 * input that is not editable any more, and closes its keyboard.
 */
export const hiddenInputProps = (isWanted: boolean) =>
    ({
        editable: isWanted,
        caretHidden: true,
        // The keys go on to the text of the page (`takeEarly` of `focus-input.ts`). The keyboard does not see that text, so
        // it would begin each of them with a capital
        autoCapitalize: 'none',
        // Enter is a new line in a page too. In an input of one line it would take the focus away, and Android would give
        // it to another view
        multiline: true,
        submitBehavior: 'newline',
        importantForAccessibility: 'no-hide-descendants',
        importantForAutofill: 'no',
    }) as const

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
    function openKeyboard(isFirst: boolean) {
        const opener = keyboard.opener()
        const isClosed = !keyboard.isKeyboardVisible()
        // With an old value of the keyboard, the page would take the first focus and no keyboard would open. After that,
        // the user can be typing. The input would cut the word off from the keyboard, and would get some of the keys. But
        // an input that goes away with the focus, as the one of a dialog, closes the keyboard.
        if (!opener || !(isFirst || isClosed || keyboard.isInputFocused())) return
        // React Native ignores the focus of an input that it thinks has it
        if (opener.isFocused() && (isFirst || isClosed)) opener.blur()
        opener.focus()
    }

    return {
        postMessage: data => view.postMessage(data),
        requestFocus(isFirst) {
            openKeyboard(isFirst)
            view.requestFocus()
        },
    }
}
