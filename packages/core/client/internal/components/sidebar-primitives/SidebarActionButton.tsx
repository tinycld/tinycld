import { OptionalIcon } from '@tinycld/core/client/internal/components/OptionalIcon'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type { LucideIcon } from 'lucide-react-native'
import { forwardRef, useState } from 'react'
import { Platform, Pressable, type PressableInstance, Text, View } from 'react-native'

interface SidebarActionButtonProps {
    label: string
    icon?: LucideIcon
    onPress?: () => void
}

export const SidebarActionButton = forwardRef<PressableInstance, SidebarActionButtonProps>(
    function SidebarActionButton({ label, icon, onPress }, ref) {
        const primaryColor = useThemeColor('primary')
        const accentFgColor = useThemeColor('accent-foreground')
        const [isHovered, setIsHovered] = useState(false)

        const hoverWebProps =
            Platform.OS === 'web'
                ? {
                      onMouseEnter: () => setIsHovered(true),
                      onMouseLeave: () => setIsHovered(false),
                  }
                : {}

        return (
            <View className="px-3 py-2">
                <Pressable
                    ref={ref}
                    accessibilityRole="button"
                    onPress={onPress}
                    {...hoverWebProps}
                >
                    <View
                        className="flex-row items-center justify-center gap-2 px-5 py-3 rounded-3xl border"
                        style={{
                            borderColor: isHovered ? primaryColor : `${primaryColor}40`,
                            backgroundColor: isHovered ? 'transparent' : `${primaryColor}12`,
                            boxShadow: isHovered ? 'none' : `0 1px 3px ${primaryColor}1A`,
                        }}
                    >
                        <OptionalIcon icon={icon} size={16} color={accentFgColor} />
                        <Text className="text-sm font-semibold text-accent-foreground">
                            {label}
                        </Text>
                    </View>
                </Pressable>
            </View>
        )
    }
)
