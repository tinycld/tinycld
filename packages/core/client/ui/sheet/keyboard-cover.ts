import { useCallback, useEffect, useRef, useState } from 'react'
import { Keyboard, type KeyboardEvent, Platform, type ViewInstance } from 'react-native'
import { useSharedValue, withTiming } from 'react-native-reanimated'

/** The host's frame in window coordinates, as `measureInWindow` gives it. */
interface HostFrame {
    y: number
    height: number
}

/** How far the keyboard, whose top edge is at `keyboardTop`, reaches up into the host. */
export function keyboardOverlap(host: HostFrame, keyboardTop: number): number {
    return Math.max(0, Math.min(host.height, host.y + host.height - keyboardTop))
}

interface CapInput {
    side: 'top' | 'bottom'
    hostHeight: number
    overlap: number
    /** The padding a bottom sheet keeps under its content (the home indicator). */
    paddingBottom: number
    /** Room a bottom sheet leaves above itself (the status bar, in the root host). */
    topReserve: number
    maxHeightPercent: number
}

/**
 * How far a sheet rises over the keyboard: a bottom sheet rises by the overlap,
 * less the home-indicator padding it no longer needs because the keyboard covers
 * that strip. A top sheet hangs from the top edge and does not rise.
 */
export function keyboardLiftFor(side: 'top' | 'bottom', overlap: number, paddingBottom: number) {
    'worklet'
    if (side === 'top') return 0
    return Math.max(0, overlap - paddingBottom)
}

/**
 * How far a centered dialog rises over the keyboard: its middle goes to the
 * middle of the room between the status bar and the keyboard.
 */
export function centeredLiftFor(overlap: number, topReserve: number) {
    'worklet'
    return Math.max(0, (overlap - topReserve) / 2)
}

/** The sheet's height cap while the keyboard covers part of the host. */
export function keyboardCap({
    side,
    hostHeight,
    overlap,
    paddingBottom,
    topReserve,
    maxHeightPercent,
}: CapInput): number {
    const reserve = side === 'bottom' ? topReserve : 0
    const free = hostHeight - keyboardLiftFor(side, overlap, paddingBottom) - reserve
    const visible = side === 'top' ? hostHeight - overlap : free
    return Math.max(0, Math.min(hostHeight * maxHeightPercent, visible))
}

interface Cover {
    overlap: number
    hostHeight: number
}

/**
 * Keeps a sheet or a centered dialog clear of the soft keyboard.
 *
 * A KeyboardAvoidingView cannot do this here: it pads its own bottom edge, but
 * the sheet is positioned absolutely against that edge, and an absolute child
 * ignores its parent's padding, so the sheet stayed under the keyboard. And on
 * Android, edge-to-edge, the window no longer resizes for the keyboard.
 *
 * Instead the keyboard's top edge is compared with the host's frame in the
 * window. The overlap is 0 when the window did resize, so this is right on both
 * platforms. `lift` is a shared value that follows the keyboard's own animation;
 * `cover` is set while the keyboard covers part of the host, for the height cap.
 * Attach `hostRef` and `onHostLayout` to a view that fills the host.
 */
export function useKeyboardCover(isActive: boolean) {
    const hostRef = useRef<ViewInstance | null>(null)
    const [cover, setCover] = useState<Cover | null>(null)
    const overlap = useSharedValue(0)

    const apply = useCallback(
        (keyboardTop: number | null, duration: number) => {
            const node = hostRef.current
            if (keyboardTop === null || !node) {
                overlap.value = withTiming(0, { duration })
                setCover(null)
                return
            }
            node.measureInWindow((_x, y, _width, height) => {
                const next = keyboardOverlap({ y, height }, keyboardTop)
                overlap.value = withTiming(next, { duration })
                setCover(next > 0 ? { overlap: next, hostHeight: height } : null)
            })
        },
        [overlap]
    )

    useEffect(() => {
        if (!isActive || Platform.OS === 'web') return
        const show = (event: KeyboardEvent) =>
            apply(event.endCoordinates.screenY, event.duration ?? 0)
        const hide = (event: KeyboardEvent) => apply(null, event?.duration ?? 0)
        // iOS sends the will- events with the keyboard's own animation timing, so
        // the sheet moves with it; Android has only the did- events.
        const subscriptions =
            Platform.OS === 'ios'
                ? [
                      Keyboard.addListener('keyboardWillShow', show),
                      Keyboard.addListener('keyboardWillChangeFrame', show),
                      Keyboard.addListener('keyboardWillHide', hide),
                  ]
                : [
                      Keyboard.addListener('keyboardDidShow', show),
                      Keyboard.addListener('keyboardDidHide', hide),
                  ]
        return () => {
            for (const subscription of subscriptions) subscription.remove()
        }
    }, [isActive, apply])

    // A sheet opened while the keyboard is already up gets no show event.
    const onHostLayout = useCallback(() => {
        if (Platform.OS === 'web' || !Keyboard.isVisible()) return
        const metrics = Keyboard.metrics()
        if (metrics) apply(metrics.screenY, 0)
    }, [apply])

    return { hostRef, onHostLayout, overlap, cover }
}
