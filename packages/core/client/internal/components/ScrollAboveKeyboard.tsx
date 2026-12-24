import type { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import type { ComponentProps } from 'react'
import { ScrollView, View } from 'react-native'

interface ScrollAboveKeyboardProps extends ComponentProps<typeof ScrollView> {
    keyboard: ReturnType<typeof useKeyboardCover>
}

/**
 * A `ScrollView` that ends at the top of the keyboard. Its parent gives the height. The measured box around it keeps its
 * size when the scroll view becomes smaller, so the covered part stays correct.
 */
export function ScrollAboveKeyboard({ keyboard, ...props }: ScrollAboveKeyboardProps) {
    const paddingBottom = keyboard.cover?.overlap ?? 0
    return (
        <View
            ref={keyboard.hostRef}
            onLayout={keyboard.onHostLayout}
            style={{ flex: 1, paddingBottom }}
        >
            <ScrollView keyboardShouldPersistTaps="handled" {...props} />
        </View>
    )
}
