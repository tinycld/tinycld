import { Text } from 'react-native'

/**
 * The policy of the document blocked an image, and the user sees a gap. The text names no other site: an image of our own
 * server is blocked too when the server sends the browser to a bucket.
 */
export function MissingImages({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return (
        <Text className="border-b border-border px-4 py-2 text-sm text-muted-foreground">
            Some images are not shown.
        </Text>
    )
}
