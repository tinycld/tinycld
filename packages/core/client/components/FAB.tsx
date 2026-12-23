import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { useDeviceInsets } from '@tinycld/core/client/lib/use-safe-area'
import { useSurfaceShadow } from '@tinycld/core/client/ui/overlay/surface-shadow'
import type { LucideIcon } from 'lucide-react-native'
import { Pressable } from 'react-native'

interface FABProps {
    icon: LucideIcon
    onPress: () => void
    accessibilityLabel: string
    isVisible: boolean
    size?: number
    iconSize?: number
}

// Approximate height of the bottom tab bar's own content (pt-2 + icon + label
// + pb-1), excluding the safe-area inset which we add separately. The FAB
// clears this plus a small gap so it floats just above the toolbar.
const BOTTOM_BAR_CONTENT_HEIGHT = 56
const FAB_GAP_ABOVE_BAR = 16

// All FABs anchor to the bottom-RIGHT corner for consistency across packages
// and sit just above the bottom tab bar. The bottom offset tracks the safe-area
// inset so the gap above the bar is uniform on notched and non-notched devices.
export function FAB({
    icon: Icon,
    onPress,
    accessibilityLabel,
    isVisible,
    size = 56,
    iconSize = 22,
}: FABProps) {
    const primaryFg = useThemeColor('primary-foreground')
    const insets = useDeviceInsets()
    const shadow = useSurfaceShadow(4)

    if (!isVisible) return null

    return (
        <Pressable
            className="absolute items-center justify-center bg-primary"
            style={{
                bottom: insets.bottom + BOTTOM_BAR_CONTENT_HEIGHT + FAB_GAP_ABOVE_BAR,
                right: 16,
                width: size,
                height: size,
                borderRadius: size / 2,
                ...shadow,
                zIndex: 50,
            }}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
        >
            <Icon size={iconSize} color={primaryFg} />
        </Pressable>
    )
}
