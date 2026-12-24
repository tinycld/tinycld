import { useAlert } from '@tinycld/core/client/internal/lib/use-alert'
import { Text } from 'react-native'

/**
 * The policy of the document blocked an image, and the user sees a gap. The text names no other site: an image of our own
 * server is blocked too when the server sends the browser to a bucket.
 */
export const IMAGES_MISSING = 'Some images are not shown.'

export const DOCUMENT_FAILED = 'The document could not be shown.'

interface SurfaceNoticeProps {
    text: string
    isVisible: boolean
}

const LINE = 'border-b border-border px-4 py-2 text-sm text-muted-foreground'

/** A line of the app above a document. */
export function SurfaceNotice({ text, isVisible }: SurfaceNoticeProps) {
    if (!isVisible) return null
    return <Text className={LINE}>{text}</Text>
}

/** The line in the place of a document. It comes some time after the document, so a screen reader speaks it. */
export function SurfaceFailure({ text }: { text: string }) {
    const alert = useAlert(text)
    return (
        <Text {...alert} className={LINE}>
            {text}
        </Text>
    )
}
