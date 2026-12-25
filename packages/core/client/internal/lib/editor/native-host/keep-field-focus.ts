/** A finger that moved this far scrolls, and does not tap. In dp. */
const TAP_SLOP = 10

/** What the `nativeEvent` of a touch has. */
interface Touch {
    pageX: number
    pageY: number
    /** The fingers on the screen. */
    touches: readonly unknown[]
}

export interface Press {
    start: (touch: Touch) => void
    move: (touch: Touch) => void
    end: () => void
    /** A scroll or another view took the press over. */
    cancel: () => void
}

interface Options<Field> {
    /** The user cannot change the text of the page now. */
    isLocked: () => boolean
    /** The input of the app that has the focus. */
    focused: () => Field | null | undefined
    /** False for an input that left the screen. */
    isThere: (field: Field) => boolean
    focus: (field: Field) => void
}

/**
 * A web view takes the focus of the app at a press, also when its text is locked, and the next key of the user is then
 * lost. The web view cannot refuse the focus without a change of the native library, so the input gets it back after a
 * tap. A scroll keeps what it did: it must not pull the page back to the input, or open a keyboard that the user closed.
 *
 * Call `start` when the press begins: JS hears of the press before it hears that the input lost the focus.
 */
export function createFieldKeeper<Field>({
    isLocked,
    focused,
    isThere,
    focus,
}: Options<Field>): Press {
    let tap: { field: Field; x: number; y: number } | null = null
    const cancel = () => {
        tap = null
    }
    return {
        start({ pageX, pageY, touches }) {
            // With a second finger it is no tap. A first finger ends a press whose end never came
            const field = touches.length === 1 && isLocked() ? focused() : null
            tap = field ? { field, x: pageX, y: pageY } : null
        },
        move({ pageX, pageY }) {
            if (tap && Math.hypot(pageX - tap.x, pageY - tap.y) > TAP_SLOP) cancel()
        },
        end() {
            const field = tap?.field
            cancel()
            if (field && isThere(field) && focused() !== field) focus(field)
        },
        cancel,
    }
}
