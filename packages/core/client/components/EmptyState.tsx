import { PressableLink } from '@tinycld/core/client/components/PressableLink'
import type { Href } from 'one'
import { Pressable, Text, View } from 'react-native'

interface EmptyStateActionPress {
    label: string
    onPress: () => void
}

interface EmptyStateActionHref {
    label: string
    href: Href
}

interface EmptyStateProps {
    message: string
    action?: EmptyStateActionPress | EmptyStateActionHref
}

export function EmptyState({ message, action }: EmptyStateProps) {
    return (
        <View className="flex-1 items-center justify-center p-5 gap-3">
            <Text className="text-lg text-muted-foreground">{message}</Text>
            <EmptyStateAction action={action} />
        </View>
    )
}

function EmptyStateAction({ action }: Pick<EmptyStateProps, 'action'>) {
    if (!action) return null
    if ('href' in action) {
        return (
            <PressableLink href={action.href}>
                <Text className="text-lg font-semibold text-link">{action.label}</Text>
            </PressableLink>
        )
    }

    return (
        <Pressable accessibilityRole="button" onPress={action.onPress}>
            <Text className="text-lg font-semibold text-link">{action.label}</Text>
        </Pressable>
    )
}
