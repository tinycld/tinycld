import { useBreakpoint } from '@tinycld/core/client/components/workspace/useBreakpoint'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import type { LucideIcon } from 'lucide-react-native'
import type { Ref } from 'react'
import { Pressable, type ViewInstance } from 'react-native'

export interface RowActionProps {
    ref?: Ref<ViewInstance>
    label: string
    icon: LucideIcon
    isDisabled?: boolean
    onPress: () => void
    onFocus?: () => void
    onBlur?: () => void
}

/** An icon button in a row of a list. `label` has the name of the row. */
export function RowAction({ ref, label, icon: Icon, isDisabled, ...events }: RowActionProps) {
    const color = useThemeColor('muted-foreground')
    // 44 px for a finger. `hitSlop` has no effect in a browser
    const padding = useBreakpoint() === 'mobile' ? 'p-3.5' : 'p-2.5'
    const state = isDisabled ? 'opacity-40' : 'hover:bg-foreground/10'
    return (
        <Pressable
            ref={ref}
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={isDisabled}
            hitSlop={{ top: 4, bottom: 4 }}
            className={`rounded-md ${padding} ${state} web:outline-none web:focus-visible:ring-2 web:focus-visible:ring-ring`}
            {...events}
        >
            <Icon size={16} color={color} />
        </Pressable>
    )
}
