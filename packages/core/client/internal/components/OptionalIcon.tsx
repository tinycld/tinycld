import type { LucideIcon } from 'lucide-react-native'

interface OptionalIconProps {
    icon: LucideIcon | undefined
    size: number
    color: string
}

/** The icon of a row or a button that has one. */
export function OptionalIcon({ icon: Icon, size, color }: OptionalIconProps) {
    if (!Icon) return null
    return <Icon size={size} color={color} />
}
