import { Text } from 'react-native'

/** The policy of the document blocked an image of another server, and the user sees a gap. */
export function MissingImages({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="border-b border-border px-4 py-2 text-sm text-muted-foreground">
            Images from other sites are not shown.
        </Text>
    )
}
