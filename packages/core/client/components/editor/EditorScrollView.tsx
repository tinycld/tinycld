import { ScrollAboveKeyboard } from '@tinycld/core/client/internal/components/ScrollAboveKeyboard'
import { useShowsField } from '@tinycld/core/client/internal/components/show-field'
import {
    type CaretScroll,
    CaretScrollContext,
    offsetForCaret,
} from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { useMemo, useRef } from 'react'
import type {
    NativeScrollEvent,
    NativeSyntheticEvent,
    ScrollViewInstance,
    ScrollViewProps,
} from 'react-native'

/**
 * A `ScrollView` for a screen with an editor in it. It ends above the keyboard of the phone, and it scrolls to the caret
 * of the editor. `KeyboardScrollView` does this only for a text input: on native, the text of an editor is in a web view,
 * and the keyboard would cover the line in which the user types. On the web it does nothing more than a `ScrollView`.
 */
export function EditorScrollView({ children, onScroll, ...props }: ScrollViewProps) {
    const keyboard = useKeyboardCover(true)
    const { hostRef, cover } = keyboard
    const scrollRef = useRef<ScrollViewInstance | null>(null)
    const offset = useRef(0)
    const overlap = cover?.overlap ?? 0
    useShowsField(scrollRef, { hostRef, overlap })

    // Another value for another height of the keyboard, so that each editor in it shows its caret again
    const scroll = useMemo<CaretScroll>(
        () => ({
            reveal: async (caret, editorTop) => {
                const top = await editorTop()
                if (top === null) return
                hostRef.current?.measureInWindow((_x, y, _width, height) => {
                    const next = offsetForCaret({
                        top: top + caret.top,
                        bottom: top + caret.bottom,
                        viewTop: y,
                        viewBottom: y + height - overlap,
                        offset: offset.current,
                    })
                    if (next !== null) scrollRef.current?.scrollTo({ y: next, animated: true })
                })
            },
        }),
        [hostRef, overlap]
    )
    const note = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        offset.current = event.nativeEvent.contentOffset.y
        onScroll?.(event)
    }

    return (
        <ScrollAboveKeyboard
            ref={scrollRef}
            scrollEventThrottle={16}
            {...props}
            keyboard={keyboard}
            onScroll={note}
        >
            <CaretScrollContext.Provider value={scroll}>{children}</CaretScrollContext.Provider>
        </ScrollAboveKeyboard>
    )
}
