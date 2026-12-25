/** A finger that moved this far scrolls, and does not tap. In dp. */
const TAP_SLOP = 10

/** A finger that stays this long selects a word, as in Android. The focus back would close the menu with Copy. */
const LONG_PRESS_MS = 400

/** The web view can wait 300 ms for a second tap before it takes the focus. */
const FOCUS_LOSS_MS = 600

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
 * A web view takes the focus of the app at a tap, also when its text is locked, and the next key of the user is then
 * lost. The web view cannot refuse the focus without a change of the native library, so the input gets it back. A scroll
 * keeps what it did: it must not pull the page back to the input, or open a keyboard that the user closed.
 *
 * On Android the input loses the focus only after the finger is up. So the keeper looks at each frame for a short time.
 */
export function createFieldKeeper<Field>({
    isLocked,
    focused,
    isThere,
    focus,
}: Options<Field>): Press {
    let tap: { field: Field; x: number; y: number; at: number } | null = null
    /** The input that can still lose the focus to the last tap. */
    let kept: Field | null = null
    let frame = 0

    const cancel = () => {
        tap = null
    }

    function endWatch() {
        cancelAnimationFrame(frame)
        kept = null
    }

    function watch(field: Field, until: number) {
        const holder = focused()
        const isOver = !isThere(field) || (holder && holder !== field) || Date.now() > until
        if (isOver) {
            endWatch()
            return
        }
        if (!holder) {
            endWatch()
            focus(field)
            return
        }
        kept = field
        frame = requestAnimationFrame(() => watch(field, until))
    }

    return {
        start({ pageX, pageY, touches }) {
            // The second one of two quick taps can come after the input lost the focus to the first one
            const field = focused() ?? kept
            endWatch()
            // With a second finger it is no tap. A first finger ends a press whose end never came
            const isTap = touches.length === 1 && isLocked()
            tap = isTap && field ? { field, x: pageX, y: pageY, at: Date.now() } : null
        },
        move({ pageX, pageY }) {
            if (tap && Math.hypot(pageX - tap.x, pageY - tap.y) > TAP_SLOP) cancel()
        },
        end() {
            const last = tap
            cancel()
            const now = Date.now()
            if (last && now - last.at < LONG_PRESS_MS) watch(last.field, now + FOCUS_LOSS_MS)
        },
        cancel,
    }
}
