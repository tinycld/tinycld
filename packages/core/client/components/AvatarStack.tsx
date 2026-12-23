import { Avatar, type AvatarProps } from '@tinycld/core/client/components/Avatar'
import { Text, View } from 'react-native'

export type AvatarStackItem = { key: string } & Omit<AvatarProps, 'size' | 'ring' | 'testID'>

interface AvatarStackProps {
    items: readonly AvatarStackItem[]
    max?: number
    size?: number
    ring?: AvatarProps['ring']
    testID?: string
}

/** Avatars in a row, each one over the one before it, with "+N" for those after `max`. */
export function AvatarStack({
    items,
    max = 4,
    size = 24,
    ring = 'none',
    testID,
}: AvatarStackProps) {
    if (items.length === 0) return null

    const visible = items.slice(0, max)
    const offset = -size / 3
    const avatars = visible.map(({ key, ...avatar }, index) => (
        <View
            key={key}
            testID={testID && `${testID}-item-${index}`}
            style={{ marginLeft: index === 0 ? 0 : offset }}
        >
            <Avatar {...avatar} size={size} ring={ring} />
        </View>
    ))

    return (
        <View testID={testID} className="flex-row items-center">
            {avatars}
            <OverflowBadge
                count={items.length - visible.length}
                size={size}
                offset={offset}
                testID={testID && `${testID}-overflow`}
            />
        </View>
    )
}

interface OverflowBadgeProps {
    count: number
    size: number
    offset: number
    testID: string | undefined
}

function OverflowBadge({ count, size, offset, testID }: OverflowBadgeProps) {
    if (count <= 0) return null

    return (
        <View
            testID={testID}
            className="items-center justify-center border border-background bg-surface-secondary"
            style={{ width: size, height: size, borderRadius: size / 2, marginLeft: offset }}
        >
            <Text className="font-semibold text-foreground" style={{ fontSize: size * 0.4 }}>
                +{count}
            </Text>
        </View>
    )
}
