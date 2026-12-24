import { ScrollAboveKeyboard } from '@tinycld/core/client/internal/components/ScrollAboveKeyboard'
import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import type { ComponentProps } from 'react'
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
function AndroidScrollView(props: KeyboardScrollViewProps) {
    const keyboard = useKeyboardCover(true)
    return <ScrollAboveKeyboard {...props} keyboard={keyboard} />
}
