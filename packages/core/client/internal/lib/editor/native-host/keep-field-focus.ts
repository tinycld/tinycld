interface Options<Field> {
    /** The input of the app that has the focus. */
    focused: () => Field | null | undefined
    /** The user types in the page of an editor, and left the input for it. */
    isEditorFocused: () => boolean
    isKeyboardVisible: () => boolean
    /** False for an input that left the screen. */
    isThere: (field: Field) => boolean
    focus: (field: Field) => void
}

/**
 * A web view takes the focus of the app at a tap, also when its text is locked, and the next key of the user is then
 * lost. The web view cannot refuse the focus without a change of the native library, so the input gets it back.
 *
 * Only the page knows that a press was a tap and that it got the focus from it. It says so after the input lost the focus,
 * because that loss is what gives the page the focus. So nothing here waits for a time.
 */
export function createFieldKeeper<Field>(options: Options<Field>) {
    const { focused, isEditorFocused, isKeyboardVisible, isThere, focus } = options
    let field: Field | null = null
    return {
        /** A finger came down on the web view, and the input still has the focus. */
        noteTouch() {
            // The second one of two quick taps can come before the input has the focus back from the first one
            const now = focused() ?? (isEditorFocused() ? null : field)
            // The focus opens the keyboard, and the user closed it
            field = isKeyboardVisible() && now ? now : null
        },
        /** The page got the focus by a tap on its locked text. */
        giveBack() {
            const last = field
            field = null
            if (last && !focused() && isThere(last)) focus(last)
        },
    }
}
