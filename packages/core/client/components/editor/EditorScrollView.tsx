import {
    type CaretScroll,
    CaretScrollContext,
    offsetForCaret,
} from '@tinycld/core/client/internal/lib/editor/native-host/caret-scroll'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { useMemo, useRef } from 'react'
import {
    type NativeScrollEvent,
    type NativeSyntheticEvent,
    ScrollView,
    type ScrollViewInstance,
    type ScrollViewProps,
    View,
} from 'react-native'

/**
 * A `ScrollView` for a screen with an editor in it. It ends above the keyboard of the phone, and it scrolls to the caret
 * of the editor. A plain `ScrollView` does this only for a text input: on native, the text of an editor is in a web view,
 * and the keyboard would cover the line in which the user types. On the web it does nothing more than a `ScrollView`.
 */
export function EditorScrollView({ children, onScroll, style, ...props }: ScrollViewProps) {
    const { hostRef, onHostLayout, cover } = useKeyboardCover(true)
    const scrollRef = useRef<ScrollViewInstance | null>(null)
    const offset = useRef(0)
    const overlap = cover?.overlap ?? 0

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
        <View ref={hostRef} onLayout={onHostLayout} style={FILL}>
            <ScrollView
                ref={scrollRef}
                keyboardShouldPersistTaps="handled"
                scrollEventThrottle={16}
                {...props}
                onScroll={note}
                style={[style, { marginBottom: overlap }]}
            >
                <CaretScrollContext.Provider value={scroll}>{children}</CaretScrollContext.Provider>
            </ScrollView>
        </View>
    )
}

const FILL = { flex: 1 }
