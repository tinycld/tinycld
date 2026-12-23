import { useCoarsePointer } from '@tinycld/core/client/internal/lib/use-coarse-pointer'
import { selectedA11y } from '@tinycld/core/client/lib/a11y-state'
import { Pressable, Text, View } from 'react-native'

function MatchPill({
    label,
    isActive,
    onPress,
}: {
    label: string
    isActive: boolean
    onPress: () => void
}) {
    // A finger needs a target of 44pt
    const size = useCoarsePointer() ? 'min-h-11 min-w-11 items-center justify-center' : ''
    return (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            {...selectedA11y(isActive)}
            className={`px-2.5 py-1 rounded-md ${size} ${isActive ? 'bg-primary' : 'border border-border'}`}
        >
            <Text className={`text-xs ${isActive ? 'text-primary-foreground' : 'text-link'}`}>
                {label}
            </Text>
        </Pressable>
    )
}

export interface MatchPillPairProps {
    match: 'all' | 'any'
    onSelect: (match: 'all' | 'any') => void
}

export function MatchPillPair({ match, onSelect }: MatchPillPairProps) {
    return (
        <View className="flex-row gap-1.5">
            <MatchPill label="all" isActive={match === 'all'} onPress={() => onSelect('all')} />
            <MatchPill label="any" isActive={match === 'any'} onPress={() => onSelect('any')} />
        </View>
    )
}
