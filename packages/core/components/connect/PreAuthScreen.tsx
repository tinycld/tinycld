import { useSafeAreaPadding } from '@tinycld/core/lib/use-safe-area'
import type { ReactNode } from 'react'
import { ScrollView, View } from 'react-native'

/**
 * The frame of the screens that show before the app opens. The background goes to each edge of the screen, and only
 * the content keeps away from the notch: in landscape on the side where the notch is, not on both.
 */
export function PreAuthScreen({
    children,
    gutter = 28,
    testID,
}: {
    children: ReactNode
    /** Minimum spacing from the edge of the app. The safe-area inset wins when
     *  it is larger — see useSafeAreaPadding. */
    gutter?: number
    testID?: string
}) {
    const padding = useSafeAreaPadding({ horizontal: gutter, top: 16, bottom: 32 })

    return (
        <View className="flex-1 bg-background" testID={testID}>
            <ScrollView
                contentContainerStyle={{ flexGrow: 1, ...padding }}
                showsVerticalScrollIndicator={false}
                // The first press on a button must not only close the keyboard
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets
            >
                {children}
            </ScrollView>
        </View>
    )
}
