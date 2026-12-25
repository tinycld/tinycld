interface Shown {
    isWanted: boolean
    isReady: boolean
}

interface Press {
    /** The page is there and only builds its editor, so it takes the focus soon. */
    isPageReady?: boolean
    /** The press ended, and not through its caller. */
    onEnd?: () => void
}

function listen<T>(listeners: Set<T>, listener: T) {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

/**
 * When the hidden input of Android can take the focus. An input that can always take it would get the focus, with the
 * keyboard, from each other input that goes away. So a page wants it only while the page has the focus or will get it.
 */
export function createFocusInput() {
    const wants = new Set<object>()
    const listeners = new Set<() => void>()
    const blurListeners = new Set<() => void>()
    const pressListeners = new Set<(isPageReady: boolean) => void>()
    /** The end of each press, and who must hear when it does not come from the caller. */
    const presses = new Map<() => void, (() => void) | undefined>()
    let shown: Shown | null = null
    let hasWindow = true
    const windowListeners = new Set<() => void>()
    let hasFocus = false
    /** A press that the hidden input did not hear of yet. */
    let newPress: Press | null = null
    /** The input that had the focus at that press. */
    let inputAtPress: object | null = null
    let otherFocused: () => object | null = () => null
    let state = { isWanted: false, isReady: true }

    function update() {
        const isWanted = wants.size > 0
        const isReady = shown === null || (shown.isWanted && shown.isReady)
        if (isWanted === state.isWanted && isReady === state.isReady) return
        state = { isWanted, isReady }
        for (const listener of [...listeners]) listener()
        tellPress()
    }

    function tellPress() {
        if (!newPress || !state.isReady) return
        const { isPageReady = false } = newPress
        newPress = null
        // JS hears of a focus only by an event, in the order of what the user did (`_onFocus` in TextInput of React
        // Native). So when JS was busy, a focus of after the press comes here before the hidden input is enabled. The
        // user is in that input now, and it keeps the focus.
        const other = otherFocused()
        if (other && other !== inputAtPress) {
            endPresses()
            return
        }
        for (const listener of [...pressListeners]) listener(isPageReady)
    }

    /** A page has the focus, or will get it. Returns the end of that. */
    function want(): () => void {
        const own = {}
        wants.add(own)
        update()
        return () => {
            wants.delete(own)
            update()
        }
    }

    function endPresses() {
        for (const [end, onEnd] of [...presses]) {
            end()
            onEnd?.()
        }
    }

    return {
        want,
        /**
         * The user pressed to edit, and the page can ask for the focus only when it has its editor. Until then, the keys
         * must not go to another input. The caller ends it when the page has the focus, or with the edit. It also ends when
         * the hidden input loses the focus: to the page, which then has its own need, or to an input that the user pressed.
         */
        wantForPress(press: Press = {}): () => void {
            inputAtPress = otherFocused()
            const endWant = want()
            const end = () => {
                presses.delete(end)
                if (presses.size === 0) newPress = null
                endWant()
            }
            presses.set(end, press.onEnd)
            newPress = press
            tellPress()
            return end
        },
        /**
         * After a press, when the hidden input can take the focus from another input. At once when there is no hidden
         * input, as on iOS. Returns the end of the listener.
         */
        onPress: (listener: (isPageReady: boolean) => void) => listen(pressListeners, listener),
        /** `look` gives the input with the focus, when it is not the hidden one. Returns the end of that. */
        lookAtOthers(look: () => object | null): () => void {
            otherFocused = look
            return () => {
                otherFocused = () => null
            }
        },
        otherFocused: () => otherFocused(),
        /** The app is in the background, and the page may never get the focus. */
        endPresses,
        isWanted: () => state.isWanted,
        /** False while there is a hidden input and Android does not let it take the focus yet. */
        isReady: () => state.isReady,
        /**
         * Android: if the window of the app has the focus. A menu is a window of its own, and it still has the focus when
         * the user chose "Edit" in it.
         */
        noteWindow(next: boolean) {
            const isBack = !hasWindow && next
            hasWindow = next
            if (!isBack) return
            for (const listener of [...windowListeners]) listener()
        },
        hasWindow: () => hasWindow,
        /** The window of the app has the focus again. Returns the end of the listener. */
        onWindowBack: (listener: () => void) => listen(windowListeners, listener),
        /** What the hidden input is on the device. Null when there is none, as on iOS. */
        note(next: Shown | null) {
            shown = next
            if (next === null) hasFocus = false
            update()
        },
        /** What Android says about the focus of the hidden input. */
        noteFocus(next: boolean) {
            const isBlur = hasFocus && !next
            hasFocus = next
            if (!isBlur) return
            for (const listener of [...blurListeners]) listener()
            endPresses()
        },
        /** The focus went on: to a page, or to another input that the user pressed. Returns the end of the listener. */
        onBlur: (listener: () => void) => listen(blurListeners, listener),
        subscribe: (listener: () => void) => listen(listeners, listener),
    }
}

export type FocusInput = ReturnType<typeof createFocusInput>

export const focusInput = createFocusInput()

/**
 * Calls back when Android has what React drew last. A command such as `focus()` runs before the changes of the same
 * frame, so an input that React just made `editable` would not take it. In each frame, React Native draws first and then
 * runs its timers. The first frame can start before the changes are sent, so the second one counts.
 */
export function onDrawn(callback: () => void): () => void {
    let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(callback)
    })
    return () => cancelAnimationFrame(frame)
}
