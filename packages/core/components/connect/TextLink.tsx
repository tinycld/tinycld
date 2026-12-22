import { Pressable, Text } from 'react-native'

interface TextLinkProps {
    label: string
    onPress: () => void
    testID?: string
}

/** The small underlined links below the forms before the sign-in. */
export function TextLink({ label, onPress, testID }: TextLinkProps) {
    return (
        <Pressable testID={testID} accessibilityRole="link" onPress={onPress} hitSlop={8}>
            <Text className="text-xs text-muted-foreground underline">{label}</Text>
        </Pressable>
    )
}
