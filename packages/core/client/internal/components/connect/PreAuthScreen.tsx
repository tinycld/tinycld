import { KeyboardScrollView } from '@tinycld/core/client/components/KeyboardScrollView'
import { setPageRegion, userActed } from '@tinycld/core/client/internal/lib/page-focus'
import { useDeviceInsets, useSafeAreaPadding } from '@tinycld/core/client/lib/use-safe-area'
import type { ReactNode } from 'react'
import { View } from 'react-native'

/** On the connect page: the hint of the field, which can have two lines, and the button. */
const BELOW_FIELD_PX = 140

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
    // The frame has the inset, so that the content does not scroll behind the clock. The content has what is left of the
    // space above it.
    const { top } = useDeviceInsets()
    const contentStyle = { flexGrow: 1, ...padding, paddingTop: padding.paddingTop - top }

    return (
        <View
            ref={setPageRegion}
            role="main"
            onTouchStart={userActed}
            className="flex-1 bg-background"
            style={{ paddingTop: top }}
            testID={testID}
        >
            <KeyboardScrollView
                spaceBelowField={BELOW_FIELD_PX}
                contentContainerStyle={contentStyle}
                showsVerticalScrollIndicator={false}
            >
                {children}
            </KeyboardScrollView>
        </View>
    )
}
