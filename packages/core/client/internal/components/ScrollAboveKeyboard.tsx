import type { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import type { ComponentProps, ReactNode } from 'react'
import { ScrollView, View } from 'react-native'

interface ScrollAboveKeyboardProps extends ComponentProps<typeof ScrollView> {
    keyboard: ReturnType<typeof useKeyboardCover>
    /** Between the scroll view and the keyboard. It does not scroll. */
    footer?: ReactNode
}

/**
 * A `ScrollView` that ends at the top of the keyboard. Its parent gives the height. The measured box around it keeps its
 * size when the scroll view becomes smaller, so the covered part stays correct.
 */
export function ScrollAboveKeyboard({ keyboard, footer, ...props }: ScrollAboveKeyboardProps) {
    const paddingBottom = keyboard.cover?.overlap ?? 0
    return (
        <View
            ref={keyboard.hostRef}
            onLayout={keyboard.onHostLayout}
            style={{ flex: 1, paddingBottom }}
        >
            <ScrollView keyboardShouldPersistTaps="handled" {...props} />
            {footer}
        </View>
    )
}
