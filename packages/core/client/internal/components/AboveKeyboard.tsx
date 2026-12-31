import { useKeyboardCover } from '@tinycld/core/client/ui/sheet/keyboard-cover'
import type { ReactNode } from 'react'
import { View } from 'react-native'

/**
 * Its content ends at the top of the keyboard. For a virtual list with a search, and for the panel of a tablet: the window
 * of a phone or a tablet stays as high as it was. A browser gives no size of its keyboard here, and nothing changes there.
 * A page with a form has `KeyboardScrollView`.
 */
export function AboveKeyboard({ children }: { children: ReactNode }) {
    const { hostRef, onHostLayout, cover } = useKeyboardCover(true)
    return (
        <View
            ref={hostRef}
            onLayout={onHostLayout}
            className="min-h-0 flex-1"
            style={{ paddingBottom: cover?.overlap ?? 0 }}
        >
            {children}
        </View>
    )
}
