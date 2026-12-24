import { Text } from 'react-native'

/**
 * The policy of the document blocked an image, and the user sees a gap. The text names no other site: an image of our own
 * server is blocked too when the server sends the browser to a bucket.
 */
export const IMAGES_MISSING = 'Some images are not shown.'

export const DOCUMENT_FAILED = 'The document could not be shown.'

/** The toolbar of the viewer has the download. */
export const DOCUMENT_SILENT =
    'This document cannot be shown here. Download it, or open it in a browser.'

interface SurfaceNoticeProps {
    text: string
    isVisible: boolean
}

/** A line of the app above a document, or in its place. */
export function SurfaceNotice({ text, isVisible }: SurfaceNoticeProps) {
    if (!isVisible) return null
    return (
        <Text className="border-b border-border px-4 py-2 text-sm text-muted-foreground">
            {text}
        </Text>
    )
}
