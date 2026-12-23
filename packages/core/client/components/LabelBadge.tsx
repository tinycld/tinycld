import { hexToRgba } from '@tinycld/core/shared/lib/color-utils'
import { Text, View } from 'react-native'

interface LabelBadgeProps {
    name: string
    color: string
}

export function LabelBadge({ name, color }: LabelBadgeProps) {
    return (
        <View
            className="flex-row px-1.5 py-px rounded border"
            style={{ backgroundColor: hexToRgba(color, 0.2), borderColor: hexToRgba(color, 0.38) }}
        >
            {/* Not in the color of the label: over its own tint, most colors cannot be read in dark mode */}
            <Text className="text-[11px] font-medium text-foreground">{name}</Text>
        </View>
    )
}

interface LabelDotsProps {
    labels: { id: string; name: string; color: string }[]
    max?: number
}

export function LabelDots({ labels, max = 3 }: LabelDotsProps) {
    if (labels.length === 0) return null

    const dots = labels
        .slice(0, max)
        .map(({ id, color }) => (
            <View key={id} className="size-2 rounded-full" style={{ backgroundColor: color }} />
        ))

    return (
        <View className="flex-row items-center gap-[3px] shrink-0">
            {dots}
            <Overflow count={labels.length - max} />
        </View>
    )
}

function Overflow({ count }: { count: number }) {
    if (count <= 0) return null
    return <Text className="text-[11px] font-medium text-muted-foreground">+{count}</Text>
}
