import type { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { useEffect, useRef } from 'react'
import {
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    type ScrollViewInstance,
    type ScrollViewProps,
    TextInput,
} from 'react-native'

/** The space between a field and the next one, and a button of 48. */
export const BELOW_PX = 80
const ABOVE_PX = 12

interface FieldInView {
    /** The space below the field that must show too. */
    below: number
    fieldTop: number
    fieldBottom: number
    viewTop: number
    viewBottom: number
    offset: number
}

/** The scroll offset that shows the button below the field too, or null. The field stays in view. All are in the window. */
export function offsetBelowField(at: FieldInView): number | null {
    const hidden = at.fieldBottom + at.below - at.viewBottom
    const free = at.fieldTop - ABOVE_PX - at.viewTop
    const move = Math.min(hidden, free)
    return move > 0 ? at.offset + move : null
}

interface RevealOptions {
    onScroll: ScrollViewProps['onScroll']
    below: number
    isOff: boolean
}

/**
 * When the keyboard opens, Android scrolls only until the field shows, and the button of a short form stays below the
 * keyboard. This scrolls on until the button shows. Gives the props for the scroll view.
 */
export function useRevealBelowField(
    { hostRef, cover }: ReturnType<typeof useKeyboardCover>,
    { onScroll, below, isOff }: RevealOptions
) {
    const scrollRef = useRef<ScrollViewInstance | null>(null)
    const offset = useRef(0)

    useEffect(() => {
        const host = hostRef.current
        const field = TextInput.State.currentlyFocusedInput()
        if (isOff || !cover || !host || !field || !host.contains(field)) return
        host.measureInWindow((_x, viewTop, _width, height) => {
            field.measureInWindow((_fieldX, fieldTop, _fieldWidth, fieldHeight) => {
                const next = offsetBelowField({
                    below,
                    fieldTop,
                    fieldBottom: fieldTop + fieldHeight,
                    viewTop,
                    viewBottom: viewTop + height - cover.overlap,
                    offset: offset.current,
                })
                if (next !== null) scrollRef.current?.scrollTo({ y: next, animated: true })
            })
        })
    }, [cover, hostRef, below, isOff])

    const note = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        offset.current = event.nativeEvent.contentOffset.y
        onScroll?.(event)
    }
    return { ref: scrollRef, onScroll: note }
}
