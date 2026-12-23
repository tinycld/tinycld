import { hexToRgba, readableTextColor } from '@tinycld/core/shared/lib/color-utils'
import { Text, View } from 'react-native'

interface LabelBadgeProps {
    name: string
    color: string
}

export function LabelBadge({ name, color }: LabelBadgeProps) {
    // A light label color (yellow, lime, pale blue) rendered as text over its
    // own 20% tint is unreadable — pull it to a darker shade of the same hue.
    const textColor = readableTextColor(color)
    return (
        <View
            className="flex-row px-1.5 rounded border"
            style={{
                paddingVertical: 1,
                backgroundColor: hexToRgba(color, 0.2),
                borderColor: hexToRgba(color, 0.38),
            }}
        >
            <Text style={{ fontSize: 11, fontWeight: '500', color: textColor }}>{name}</Text>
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
