import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { useThemeColor } from '@tinycld/core/client/lib/use-app-theme'
import { Menu } from '@tinycld/core/client/ui/menu'
import { ChevronDown } from 'lucide-react-native'
import { useState } from 'react'
import { Pressable, Text } from 'react-native'

export interface PickItem {
    id: string
    label: string
    isSelected?: boolean
    onSelect: () => void
}

interface PickMenuProps {
    label: string
    /** Says what the menu picks, for a screen reader: "Condition field". */
    purpose: string
    items: PickItem[]
    testID: string
    /** `touch` is 44pt tall on each device, for a primary form control. `compact` is 44pt only for a finger. */
    size?: 'compact' | 'touch'
    /**
     * A disabled chip shows dimmed, reads as disabled to a screen reader, and opens
     * nothing: no press, no web Tab stop, no Enter or Space. A menu that was already open
     * when the chip became disabled shows its rows disabled: none of them picks.
     */
    isDisabled?: boolean
}

const SIZE_CLASS = {
    touch: 'min-w-40 flex-row items-center justify-between gap-2 border border-border rounded-md px-3',
    compact: 'flex-row items-center gap-1 border border-border rounded-md px-2 py-1',
} as const

/** A chip that opens a short menu of choices; each row's test id is `${testID}-${id}`. */
export function PickMenu({
    label,
    purpose,
    items,
    testID,
    size = 'compact',
    isDisabled = false,
}: PickMenuProps) {
    const muted = useThemeColor('muted-foreground')
    const [isOpen, setOpen] = useState(false)
    const touchTarget = useTouchTarget()
    // The disabled Pressable drops its press and, on web, its Tab stop (tabIndex -1).
    const className = `${SIZE_CLASS[size]} ${touchTarget} ${isDisabled ? 'opacity-50' : ''}`
    const rows = items.map(item => (
        <Menu.Item
            key={item.id}
            label={item.label}
            isSelected={item.isSelected}
            isDisabled={isDisabled}
            onSelect={item.onSelect}
            testID={`${testID}-${item.id}`}
        />
    ))
    const trigger = (
        <Pressable
            className={className}
            style={size === 'touch' ? { minHeight: 44 } : undefined}
            accessibilityRole="button"
            accessibilityLabel={`${purpose}: ${label}`}
            aria-haspopup="menu"
            aria-expanded={isOpen}
            disabled={isDisabled}
            aria-disabled={isDisabled || undefined}
            accessibilityState={{ disabled: isDisabled }}
            testID={testID}
        >
            <Text className="text-foreground text-sm">{label}</Text>
            <ChevronDown size={12} color={muted} />
        </Pressable>
    )
    return (
        <Menu presentation="popover" trigger={trigger} onOpenChange={setOpen}>
            {rows}
        </Menu>
    )
}
