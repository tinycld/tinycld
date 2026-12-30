import { mergeRefs } from '@gluestack-ui/utils/common'
import {
    BELOW_PX,
    useRevealBelowField,
} from '@tinycld/core/client/internal/components/reveal-below-field'
import { ScrollAboveKeyboard } from '@tinycld/core/client/internal/components/ScrollAboveKeyboard'
import { useShowsField } from '@tinycld/core/client/internal/components/show-field'
import {
    ShowInScrollContext,
    useShowInScroll,
} from '@tinycld/core/client/internal/lib/show-in-scroll'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import { type ComponentProps, useMemo } from 'react'
import { Platform, ScrollView, View } from 'react-native'

interface KeyboardScrollViewProps extends ComponentProps<typeof ScrollView> {
    /**
     * The space below a field that must show above the keyboard of a phone too. Give it when more than a button is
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
    // The browser does this itself
    if (Platform.OS === 'web') return <ScrollView keyboardShouldPersistTaps="handled" {...props} />
    return <PhoneScrollView spaceBelowField={spaceBelowField} {...props} />
}

function PhoneScrollView({
    ref,
    onScroll,
    onFocus,
    onScrollBeginDrag,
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
    useShowsField(ownRef, { hostRef: keyboard.hostRef, overlap: keyboard.cover?.overlap, isOff })
    const mergedRef = useMemo(() => mergeRefs([ref ?? null, ownRef]), [ref, ownRef])
    const shown = useShowInScroll({ scrollRef: ownRef, offset: reveal.offset })
    const Scroller = Platform.OS === 'ios' ? ScrollWithInset : ScrollAboveKeyboard
    return (
        <ShowInScrollContext value={shown.show}>
            <Scroller
                scrollEventThrottle={16}
                {...props}
                ref={mergedRef}
                onScroll={event => {
                    reveal.onScroll(event)
                    shown.onScrolled()
                }}
                onScrollBeginDrag={event => {
                    shown.onDrag()
                    onScrollBeginDrag?.(event)
                }}
                onFocus={reveal.onFocus}
                keyboard={keyboard}
            />
        </ShowInScrollContext>
    )
}

/**
 * iOS gives the scroll view an inset that moves with the keyboard. Android has no such inset, and its window does not
 * become smaller for the keyboard, so `ScrollAboveKeyboard` ends there at the top of the keyboard.
 */
function ScrollWithInset({ keyboard, ...props }: ComponentProps<typeof ScrollAboveKeyboard>) {
    return (
        <View ref={keyboard.hostRef} onLayout={keyboard.onHostLayout} style={{ flex: 1 }}>
            <ScrollView
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets
                {...props}
            />
        </View>
    )
}
