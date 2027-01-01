import { useBreakpoint } from '@tinycld/core/client/components/workspace/use-breakpoint'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useWorkspaceStore } from '@tinycld/core/client/lib/stores/workspace-store'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type { LucideIcon } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'

interface SidebarItemProps {
    label: string
    icon?: LucideIcon
    colorDot?: string
    isActive?: boolean
    badge?: string | number
    closesDrawer?: boolean
    onPress?: () => void
    testID?: string
}

export function SidebarItem({
    label,
    icon: Icon,
    colorDot,
    isActive,
    badge,
    closesDrawer,
    onPress,
    testID,
}: SidebarItemProps) {
    const activeIndicatorColor = useThemeColor('active-indicator')
    const activeTextColor = useThemeColor('link')
    const mutedColor = useThemeColor('muted-foreground')
    const setDrawerOpen = useWorkspaceStore(s => s.setDrawerOpen)
    const isMobile = useBreakpoint() === 'mobile'
    const touchTarget = useTouchTarget()

    const handlePress = () => {
        onPress?.()
        // At once, with no timer: a timer would also close a drawer that the user opens
        // again after the press.
        if (closesDrawer && isMobile) setDrawerOpen(false)
    }

    const icon = Icon ? <Icon size={18} color={isActive ? activeTextColor : mutedColor} /> : null

    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            // Tells a screen reader (and a test) which item is the screen on show.
            aria-current={isActive ? 'page' : undefined}
            onPress={handlePress}
            className={`flex-row items-center gap-2.5 px-3 py-2 rounded-lg ${touchTarget}`}
            style={isActive ? { backgroundColor: `${activeIndicatorColor}18` } : undefined}
        >
            {colorDot ? (
                <View
                    style={{
                        width: 10,
                        height: 10,
                        borderRadius: 5,
                        backgroundColor: colorDot,
                    }}
                />
            ) : (
                icon
            )}
            <Text
                numberOfLines={1}
                className={`flex-1 text-sm ${isActive ? 'font-semibold' : 'text-foreground'}`}
                style={isActive ? { color: activeTextColor } : undefined}
            >
                {label}
            </Text>
            <Badge value={badge} color={mutedColor} />
        </Pressable>
    )
}

function Badge({ value, color }: { value: string | number | undefined; color: string }) {
    if (value == null) return null
    return (
        <View
            style={{
                paddingHorizontal: 6,
                paddingVertical: 2,
                borderRadius: 10,
                minWidth: 22,
                alignItems: 'center',
                backgroundColor: `${color}30`,
            }}
        >
            <Text className="text-[11px] font-semibold text-muted-foreground">{value}</Text>
        </View>
    )
}
