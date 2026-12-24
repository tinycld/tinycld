interface Shown {
    isWanted: boolean
    isReady: boolean
}

/**
 * When the hidden input of Android can take the focus. An input that can always take it would get the focus, with the
 * keyboard, from each other input that goes away. So a page wants it only while the page has the focus or will get it.
 */
export function createFocusInput() {
    const wants = new Set<object>()
    const listeners = new Set<() => void>()
    let shown: Shown | null = null
    let state = { isWanted: false, isReady: true }

    function update() {
        const isWanted = wants.size > 0
        const isReady = shown === null || (shown.isWanted && shown.isReady)
        if (isWanted === state.isWanted && isReady === state.isReady) return
        state = { isWanted, isReady }
        for (const listener of [...listeners]) listener()
    }

    return {
        /** A page has the focus, or will get it. Returns the end of that. */
        want(): () => void {
            const own = {}
            wants.add(own)
            update()
            return () => {
                wants.delete(own)
                update()
            }
        },
        isWanted: () => state.isWanted,
        /** False while there is a hidden input and Android does not let it take the focus yet. */
        isReady: () => state.isReady,
        /** What the hidden input is on the device. Null when there is none, as on iOS. */
        note(next: Shown | null) {
            shown = next
            update()
        },
        subscribe(listener: () => void) {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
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
