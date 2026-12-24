import { useEffect, useRef } from 'react'

/**
 * A message can come a short time after the end of the load: 3 s, in steps. When the app stands still (in the background
 * of a device, in a frozen tab, below the print dialog of a browser), the time of a timer is over at once after it. The
 * document can wake up later than the app. So that ends only one step.
 */
const STEP_MS = 1000
const STEPS = 3

/**
 * Calls `onSilent` when the document of this view did not tell its height by some time after the end of its load. An old
 * browser or web view, or one that did not get a script, shows an empty frame or a document that is cut and has dead links.
 * The end of a load comes after its frame and its scripts, so a document that works spoke by then.
 */
export function useSilence(onSilent: () => void) {
    const isHeard = useRef(false)
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    const stop = () => clearTimeout(timer.current)
    const wait = (steps: number) => {
        timer.current = setTimeout(() => (steps > 1 ? wait(steps - 1) : onSilent()), STEP_MS)
    }
    useEffect(() => () => clearTimeout(timer.current), [])
    return {
        onHeard: () => {
            isHeard.current = true
            stop()
        },
        onLoadEnd: () => {
            stop()
            if (!isHeard.current) wait(STEPS)
        },
    }
}
