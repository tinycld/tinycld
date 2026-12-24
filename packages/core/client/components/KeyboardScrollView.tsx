import { mergeRefs } from '@gluestack-ui/utils/common'
import { useRevealBelowField } from '@tinycld/core/client/internal/components/reveal-below-field'
import { ScrollAboveKeyboard } from '@tinycld/core/client/internal/components/ScrollAboveKeyboard'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { type ComponentProps, useMemo } from 'react'
import { Platform, ScrollView } from 'react-native'

type KeyboardScrollViewProps = ComponentProps<typeof ScrollView>

/**
 * The `ScrollView` of a page with a field. The user can scroll to the end of the page while the keyboard is open, and one
 * press on a button works then. It fills its parent. Not for the body of a sheet, which rises above the keyboard itself,
 * and not inside another scroll view. A screen with an editor has `EditorScrollView`.
 */
export function KeyboardScrollView(props: KeyboardScrollViewProps) {
    if (Platform.OS === 'android') return <AndroidScrollView {...props} />
    return (
        <ScrollView
            keyboardShouldPersistTaps="handled"
            // iOS only
            automaticallyAdjustKeyboardInsets
            {...props}
        />
    )
}

/** The window of Android does not become smaller for the keyboard, and the system gives the scroll view no inset. */
function AndroidScrollView({ ref, onScroll, ...props }: KeyboardScrollViewProps) {
    const keyboard = useKeyboardCover(true)
    // A scroll would put the field below a pinned row, whose height nobody knows here
    const hasPinnedRows = Boolean(props.stickyHeaderIndices?.length)
    const reveal = useRevealBelowField(keyboard, onScroll, hasPinnedRows)
    const ownRef = reveal.ref
    const mergedRef = useMemo(() => mergeRefs([ref ?? null, ownRef]), [ref, ownRef])
    return (
        <ScrollAboveKeyboard
            scrollEventThrottle={16}
            {...props}
            ref={mergedRef}
            onScroll={reveal.onScroll}
            keyboard={keyboard}
        />
    )
}
