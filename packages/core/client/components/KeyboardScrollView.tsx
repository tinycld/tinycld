import { mergeRefs } from '@gluestack-ui/utils/common'
import {
    BELOW_PX,
    useRevealBelowField,
} from '@tinycld/core/client/internal/components/reveal-below-field'
import { ScrollAboveKeyboard } from '@tinycld/core/client/internal/components/ScrollAboveKeyboard'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { type ComponentProps, useMemo } from 'react'
import { Platform, ScrollView } from 'react-native'

interface KeyboardScrollViewProps extends ComponentProps<typeof ScrollView> {
    /**
     * Android only: the space below a field that must show above the keyboard too. Give it when more than a button is
     * there, such as a hint.
     */
    spaceBelowField?: number
}

/**
 * The `ScrollView` of a page with a field. The user can scroll to the end of the page while the keyboard is open, and one
 * press on a button works then. It fills its parent. Not for the body of a sheet, which rises above the keyboard itself,
 * and not inside another scroll view. A screen with an editor has `EditorScrollView`.
 */
export function KeyboardScrollView({
    spaceBelowField = BELOW_PX,
    ...props
}: KeyboardScrollViewProps) {
    if (Platform.OS === 'android')
        return <AndroidScrollView spaceBelowField={spaceBelowField} {...props} />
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
function AndroidScrollView({
    ref,
    onScroll,
    onFocus,
    spaceBelowField,
    ...props
}: KeyboardScrollViewProps & { spaceBelowField: number }) {
    const keyboard = useKeyboardCover(true)
    // A scroll would put the field below a pinned row, whose height nobody knows here
    const isOff = Boolean(props.stickyHeaderIndices?.length)
    const reveal = useRevealBelowField(keyboard, {
        onScroll,
        onFocus,
        below: spaceBelowField,
        isOff,
    })
    const ownRef = reveal.ref
    const mergedRef = useMemo(() => mergeRefs([ref ?? null, ownRef]), [ref, ownRef])
    return (
        <ScrollAboveKeyboard
            scrollEventThrottle={16}
            {...props}
            ref={mergedRef}
            onScroll={reveal.onScroll}
            onFocus={reveal.onFocus}
            keyboard={keyboard}
        />
    )
}
