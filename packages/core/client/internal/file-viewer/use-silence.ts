import { useEffect, useRef } from 'react'

/** A message can come a short time after the end of the load. */
const SILENT_MS = 3000

/**
 * Calls `onSilent` when the document of this view did not tell its height by some time after the end of its load. An old web
 * view, or one that did not get a script, shows an empty frame or a document that is cut and has dead links. The end of a
 * load comes after its frame and its scripts, so a document that works spoke by then.
 */
export function useSilence(onSilent: () => void) {
    const isHeard = useRef(false)
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
    const stop = () => clearTimeout(timer.current)
    useEffect(() => () => clearTimeout(timer.current), [])
    return {
        onHeard: () => {
            isHeard.current = true
            stop()
        },
        onLoadEnd: () => {
            stop()
            if (!isHeard.current) timer.current = setTimeout(onSilent, SILENT_MS)
        },
    }
}
