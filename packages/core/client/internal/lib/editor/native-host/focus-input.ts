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
    /**
     * What the hidden input has. It keeps its text while it is wanted: a command that empties it can reach Android after
     * the next key, and that key would then come two times or not at all.
     */
    let text = ''
    /** The start of `text` that is no new key: `early` had it, or it is from an edit that is over. */
    let known = ''
    /** What the user typed before the page had the focus, until the page gets it. */
    let early = ''
    /** A press that the hidden input did not hear of yet. */
    let newPress: Press | null = null
    const pressWaits: (() => void)[] = []
    /** The input that had the focus at that press. */
    let inputAtPress: object | null = null
    let otherFocused: () => object | null = () => null
    let state = { isWanted: false, isReady: true }

    function update() {
        const isWanted = wants.size > 0
        const isReady = shown === null || (shown.isWanted && shown.isReady)
        if (isWanted === state.isWanted && isReady === state.isReady) return
        // The keys were for an edit that is over
        if (isWanted !== state.isWanted) {
            early = ''
            known = text
        }
        state = { isWanted, isReady }
        for (const listener of [...listeners]) listener()
        tellPress()
    }

    function takeNewPress(): Press | null {
        const press = newPress
        newPress = null
        for (const resolve of pressWaits.splice(0)) resolve()
        return press
    }

    function tellPress() {
        if (!newPress || !state.isReady) return
        const { isPageReady = false } = takeNewPress() ?? {}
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
                if (presses.size === 0) takeNewPress()
                endWant()
            }
            presses.set(end, press.onEnd)
            newPress = press
            tellPress()
            return end
        },
        /**
         * When the hidden input was told of the last press, or at once with no such press. Work that keeps JS busy waits for
         * it: Android gives the keys to the hidden input also while JS is busy, but the focus comes from JS.
         */
        afterPress: () =>
            newPress ? new Promise<void>(resolve => pressWaits.push(resolve)) : Promise.resolve(),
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
            early += text.slice(known.length)
            known = text
            for (const listener of [...blurListeners]) listener()
            endPresses()
        },
        /** The whole text of the hidden input, after each key and when it was emptied. */
        noteText(next: string) {
            text = next
            // A key that Android sends after the end of the edit is not for the next one
            if (!state.isWanted) known = next
            // The user can delete more than the new keys
            else while (!next.startsWith(known)) known = known.slice(0, -1)
        },
        /**
         * What the user typed before the hidden input lost the focus. Only the page that got the focus may take it, and
         * only one time. When the user goes to another input in place of the page, nobody takes it.
         */
        takeEarly(): string {
            const taken = early
            early = ''
            return taken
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
