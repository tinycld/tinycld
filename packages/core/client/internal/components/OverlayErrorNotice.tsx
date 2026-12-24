import { reportRenderError } from '@tinycld/core/client/internal/lib/render-error'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { OverlayPortal } from '@tinycld/core/client/ui/overlay'
import { useInertExempt } from '@tinycld/core/client/ui/overlay/use-inert-exempt'
import { AlertTriangle } from 'lucide-react-native'
import type { ErrorBoundaryProps } from 'one'
import { useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'

/**
 * Shows when the messages, the connection notice or the shortcuts threw. The page stays, but the user must know that no
 * message shows until the next try.
 */
export function OverlayErrorNotice({ error, retry }: ErrorBoundaryProps) {
    const iconColor = useThemeColor('danger')
    const { top } = useDeviceInsets()
    const inertExemptRef = useInertExempt()
    useEffect(() => reportRenderError(error), [error])
    return (
        <OverlayPortal host="notices">
            <View
                ref={inertExemptRef}
                pointerEvents="box-none"
                className="absolute left-0 right-0 z-50 items-center"
                style={{ top: top + 8 }}
                testID="overlay-error"
            >
                <Pressable
                    testID="overlay-error-retry"
                    onPress={() => void retry()}
                    accessibilityRole="button"
                    accessibilityLiveRegion="polite"
                    className="flex-row items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 shadow-sm"
                >
                    <AlertTriangle size={14} color={iconColor} />
                    <Text className="text-xs font-medium text-foreground">
                        Messages do not show. Tap to try again
                    </Text>
                </Pressable>
            </View>
        </OverlayPortal>
    )
}
