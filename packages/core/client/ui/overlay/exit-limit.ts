import { useCallback, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

/** For the frames between the unmount and the start of the exit. */
const MARGIN_MS = 100

/** The names of Reanimated (`handleExitingAnimation` in `layoutReanimation/web`). */
interface ExitCopy extends HTMLElement {
    removedAfterAnimation?: boolean
}

function endExit(element: HTMLElement & { dummyClone?: ExitCopy }) {
    const copy = element.dummyClone
    // Reanimated ended it
    if (!copy) return
    // Else the observer of Reanimated puts the copy back in the page
    copy.removedAfterAnimation = true
    // A late event has nothing to do
    copy.onanimationend = null
    copy.remove()
    delete element.dummyClone
}

/**
 * The ref of an animated layer with a predefined exit of `duration` ms. On web, Reanimated plays the exit on a copy of the
 * layer, and only the end event of the browser takes that copy away. When the event does not come, the copy stays above
 * the page and takes each press. This takes it away after the exit.
 *
 * The time limit is for the element that went, so it does not touch the next open of the same surface.
 */
export function useExitLimit(duration: number) {
    const last = useRef<ViewInstance | null>(null)
    return useCallback(
        (next: ViewInstance | null) => {
            const gone = last.current
            last.current = next
            if (Platform.OS !== 'web' || next !== null || gone === null) return
            // On web the instance is the element
            setTimeout(() => endExit(gone as unknown as HTMLElement), duration + MARGIN_MS)
        },
        [duration]
    )
}
