import { useCallback, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'

/** The first look at the exit is this long after its length, and the next looks have this pause between them. */
const PAUSE_MS = 100

/** On a slow machine the exit starts late. It gets this many times its length, and not more. */
const MOST_LENGTHS = 5

/** `dummyClone` is a name of Reanimated (`handleExitingAnimation` in `layoutReanimation/web`). */
type Layer = HTMLElement & { dummyClone?: HTMLElement }

const isMoving = (copy: HTMLElement) =>
    copy.getAnimations().some(({ playState }) => playState === 'running')

function endExit(copy: HTMLElement) {
    // The clean-up of Reanimated: it also gives the children back to the layer, which React can show again
    copy.onanimationend?.(new AnimationEvent('animationend'))
    // A late event has nothing to do
    copy.onanimationend = null
}

function watchExit(layer: Layer, duration: number, waited: number) {
    const copy = layer.dummyClone
    // Reanimated ended it
    if (!copy) return
    const left = MOST_LENGTHS * duration - waited
    if (left <= 0 || !isMoving(copy)) return endExit(copy)
    const pause = Math.min(PAUSE_MS, left)
    setTimeout(() => watchExit(layer, duration, waited + pause), pause)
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
    const gone = useRef<{ layer: ViewInstance; timer: ReturnType<typeof setTimeout> } | null>(null)
    return useCallback(
        (next: ViewInstance | null) => {
            const layer = last.current
            last.current = next
            if (Platform.OS !== 'web') return
            // The same element came back, as StrictMode does at each mount: it did not go
            if (next !== null && next === gone.current?.layer) {
                clearTimeout(gone.current.timer)
                gone.current = null
            }
            if (next !== null || layer === null) return
            const wait = duration + PAUSE_MS
            // On web the instance is the element
            const watch = () => watchExit(layer as unknown as Layer, duration, wait)
            gone.current = { layer, timer: setTimeout(watch, wait) }
        },
        [duration]
    )
}
