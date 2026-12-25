interface Options<Field> {
    /** The user cannot change the text of the page now. */
    isLocked: () => boolean
    /** The input of the app that has the focus. */
    focused: () => Field | null | undefined
    focus: (field: Field) => void
}

/**
 * A web view takes the focus of the app at a press, also when its text is locked, and the next key of the user is then
 * lost. The web view cannot refuse the focus without a change of the native library, so the input gets it back at the end
 * of the press. The text still scrolls, and its links still work.
 *
 * Call `start` when the press begins: JS hears of the press before it hears that the input lost the focus.
 */
export function createFieldKeeper<Field>({ isLocked, focused, focus }: Options<Field>) {
    let kept: Field | null = null
    return {
        start() {
            // A second finger comes when the input has no focus any more
            if (isLocked()) kept ??= focused() ?? null
        },
        /** The press ended, or a scroll took it over. */
        end() {
            const field = kept
            kept = null
            if (field && focused() !== field) focus(field)
        },
    }
}
