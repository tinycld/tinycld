import { useCallback, useRef } from 'react'
import { Platform, type ViewInstance } from 'react-native'
import { setInert } from './set-inert'

/** The first look at the exit is this long after its length, and the next looks have this pause between them. */
const PAUSE_MS = 100

/** On a slow machine the exit starts late. It gets this many times its length, and not more. */
const MOST_LENGTHS = 5

/** `dummyClone` is a name of Reanimated (`handleExitingAnimation` in `layoutReanimation/web`). */
type Layer = HTMLElement & { dummyClone?: HTMLElement }

const isMoving = (copy: HTMLElement) =>
    Platform.OS === 'web' && copy.getAnimations().some(({ playState }) => playState === 'running')

function endExit(copy: HTMLElement) {
    if (Platform.OS !== 'web') return
    // The clean-up of Reanimated: it also gives the children back to the layer, which React can show again
    copy.onanimationend?.(new AnimationEvent('animationend'))
    // A late event has nothing to do
    copy.onanimationend = null
}

/**
 * A timer that ends with the page. The exit can outlive its component, so no clean-up of React ends the watch, and the
 * `setTimeout` of a unit test is the one of Node, which goes on after the page. So is its `requestAnimationFrame`, which
 * Reanimated replaces there. Gives the function that stops it.
 */
function afterOnPage(ms: number, run: () => void) {
    const signal = AbortSignal.timeout(ms)
    signal.addEventListener('abort', run, { once: true })
    return () => signal.removeEventListener('abort', run)
}

/**
 * It ends the exit at the second look that finds it over, and not at the first one: the browser sends its end event in the
 * next frame, some ms after the animation says `finished`. In that time the event is on its way, and not lost.
 */
function watchExit(layer: Layer, duration: number, waited: number, wasOver = false) {
    const copy = layer.dummyClone
    // Reanimated ended it
    if (!copy) return
    const left = MOST_LENGTHS * duration - waited
    const isOver = !isMoving(copy)
    if (left <= 0 || (isOver && wasOver)) return endExit(copy)
    const pause = Math.min(PAUSE_MS, left)
    afterOnPage(pause, () => watchExit(layer, duration, waited + pause, isOver))
}

/**
 * The ref of an animated layer with a predefined exit of `duration` ms. On web, Reanimated plays the exit on a copy of the
 * layer, and only the end event of the browser takes that copy away. When the event does not come, the copy stays above
 * the page. This takes it away after the exit.
 *
 * The copy is `inert` from its start: a closed layer takes no press, as a Sheet that slides out. The press was lost
 * without that, also after the end of the fade, until the browser sent the event.
 *
 * The time limit is for the element that went, so it does not touch the next open of the same surface.
 */
export function useExitLimit(duration: number) {
    const last = useRef<ViewInstance | null>(null)
    const gone = useRef<{ layer: ViewInstance; stop: () => void } | null>(null)
    return useCallback(
        (next: ViewInstance | null) => {
            const layer = last.current
            last.current = next
            if (Platform.OS !== 'web') return
            // The same element came back, as StrictMode does at each mount: it did not go
            if (next !== null && next === gone.current?.layer) {
                gone.current.stop()
                gone.current = null
            }
            if (next !== null || layer === null) return
            const wait = duration + PAUSE_MS
            // On web the instance is the element
            const element = layer as unknown as Layer
            // Reanimated made the copy before React takes the ref away
            if (element.dummyClone) setInert(element.dummyClone, true)
            const watch = () => watchExit(element, duration, wait)
            gone.current = { layer, stop: afterOnPage(wait, watch) }
        },
        [duration]
    )
}
