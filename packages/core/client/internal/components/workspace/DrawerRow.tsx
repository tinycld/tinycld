import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Check, type LucideIcon } from 'lucide-react-native'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

interface DrawerRowProps {
    label: string
    Icon: LucideIcon
    onPress: () => void
    /** The current choice. */
    isActive?: boolean
    hasCheck?: boolean
    isDisabled?: boolean
    accessibilityLabel?: string
    testID?: string
    /** At the end of the row, such as a number. */
    children?: ReactNode
}

/** One row of the More drawer. */
export function DrawerRow({
    label,
    Icon,
    onPress,
    isActive = false,
    hasCheck = false,
    isDisabled = false,
    accessibilityLabel,
    testID,
    children,
}: DrawerRowProps) {
    const color = useThemeColor(isActive ? 'rail-active-text' : 'rail-text')
    return (
        <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel ?? label}
            className="flex-row items-center gap-3.5 rounded-lg px-4 py-3.5"
            disabled={isDisabled}
            onPress={onPress}
        >
            <Icon size={20} color={color} />
            <Text numberOfLines={1} className="flex-1 text-base font-medium" style={{ color }}>
                {label}
            </Text>
            {children}
            <CheckMark isVisible={hasCheck} color={color} />
        </Pressable>
    )
}

function CheckMark({ isVisible, color }: { isVisible: boolean; color: string }) {
    if (!isVisible) return null
    return <Check size={18} color={color} />
}

export function DrawerDivider() {
    return <View className="mx-3 my-2 h-px bg-rail-text opacity-20" />
}
