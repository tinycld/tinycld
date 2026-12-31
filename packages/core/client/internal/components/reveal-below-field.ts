import { roomAbove } from '@tinycld/core/client/internal/components/show-field'
import { noteFieldScroll } from '@tinycld/core/client/internal/lib/show-in-scroll'
import type { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { useEffect, useRef, useState } from 'react'
import {
    type FocusEvent,
    Keyboard,
    type LayoutChangeEvent,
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

function scrollToField(scroll: ScrollViewInstance | null, y: number | null) {
    if (y === null) return
    noteFieldScroll()
    scroll?.scrollTo({ y, animated: true })
}

interface RevealOptions {
    onScroll: ScrollViewProps['onScroll']
    onFocus: ScrollViewProps['onFocus']
    below: number
    isOff: boolean
}

/**
 * When the keyboard opens, or the user goes to another field, a phone scrolls only until the field shows, and the button
 * of a short form stays below the keyboard. This scrolls on until the button shows. Gives the props for the scroll view.
 */
export function useRevealBelowField(
    { hostRef, cover }: ReturnType<typeof useKeyboardCover>,
    { onScroll, onFocus, below, isOff }: RevealOptions
) {
    const scrollRef = useRef<ScrollViewInstance | null>(null)
    const offset = useRef(0)
    // The keyboard stays open when the user goes to the next field, so the place of the keyboard alone is not enough
    const [focusCount, setFocusCount] = useState(0)

    useEffect(() => {
        // The effect must run again for each field, and the focused field is not a value that React knows
        void focusCount
        const host = hostRef.current
        const field = TextInput.State.currentlyFocusedInput()
        if (isOff || !cover || !host || !field || !host.contains(field)) return
        const reveal = () =>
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
                    scrollToField(scrollRef.current, next)
                })
            })
        // Android makes the scroll view smaller in the first frame. Before that, a page at its end cannot scroll on. And
        // with its new size, the scroll view starts a scroll of its own that ends when the field shows: this one comes
        // after it and stops it. iOS also scrolls to the field itself, and `offset` must have the end of that scroll.
        let frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(reveal)
        })
        return () => cancelAnimationFrame(frame)
    }, [cover, focusCount, hostRef, below, isOff])

    const note = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        offset.current = event.nativeEvent.contentOffset.y
        onScroll?.(event)
    }
    const noteField = (event: FocusEvent) => {
        setFocusCount(count => count + 1)
        onFocus?.(event)
    }
    return { ref: scrollRef, offset, onScroll: note, onFocus: noteField }
}

/**
 * For a field that is cut or out of sight above, after a turn of the phone or a submit with a bad value. A field that is
 * higher than the view stays when a part of it is in sight.
 */
export function offsetInLayer(at: FieldInView): number | null {
    const viewHeight = at.viewBottom - at.viewTop
    const fieldHeight = at.fieldBottom - at.fieldTop
    const isInSight = at.fieldBottom > at.viewTop
    const isWhole = at.fieldTop >= at.viewTop
    if (isWhole || (isInSight && fieldHeight > viewHeight)) return offsetBelowField(at)
    const above = roomAbove(viewHeight, fieldHeight)
    return Math.max(0, at.offset - (at.viewTop + above - at.fieldTop))
}

/**
 * The same for the body of a sheet or a dialog. The layer itself makes room for the keyboard, so the body only gets
 * smaller, and its new height tells that. A turn of the phone with the keyboard open changes the height too.
 */
export function useRevealInLayer(below: number) {
    const scrollRef = useRef<ScrollViewInstance | null>(null)
    const offset = useRef(0)
    const height = useRef<number | null>(null)
    const frame = useRef(0)
    useEffect(() => () => cancelAnimationFrame(frame.current), [])

    const reveal = () => {
        const body = scrollRef.current
        const field = TextInput.State.currentlyFocusedInput()
        if (!body || !field || !body.contains(field)) return
        body.measureInWindow((_x, viewTop, _width, viewHeight) => {
            field.measureInWindow((_fieldX, fieldTop, _fieldWidth, fieldHeight) => {
                const next = offsetInLayer({
                    below,
                    fieldTop,
                    fieldBottom: fieldTop + fieldHeight,
                    viewTop,
                    viewBottom: viewTop + viewHeight,
                    offset: offset.current,
                })
                scrollToField(scrollRef.current, next)
            })
        })
    }
    // Behind the scroll that the phone starts itself, as in `useRevealBelowField`
    const revealSoon = () => {
        cancelAnimationFrame(frame.current)
        frame.current = requestAnimationFrame(() => {
            frame.current = requestAnimationFrame(reveal)
        })
    }
    return {
        ref: scrollRef,
        offset,
        onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
            offset.current = event.nativeEvent.contentOffset.y
        },
        onLayout: (event: LayoutChangeEvent) => {
            const before = height.current
            height.current = event.nativeEvent.layout.height
            if (before === null || before === height.current) return
            // More room without a keyboard: the user closed it, and can be at another place than the field
            if (height.current < before || Keyboard.isVisible()) revealSoon()
        },
        // The keyboard stays open when the user goes to the next field, and the height stays too
        onFocus: () => {
            if (Keyboard.isVisible()) revealSoon()
        },
    }
}
