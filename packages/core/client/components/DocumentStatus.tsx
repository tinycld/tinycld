import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'
import { Text, View } from 'react-native'

type Shown = Pick<DocumentRoom, 'status' | 'isUnsaved'>

/**
 * What a person must know about a live document: that an edit is not saved, that the server is away, or that they cannot
 * change it. It is empty while there is nothing to know. It keeps its place, so that the page does not move.
 *
 *     <DocumentStatus room={useDocumentRoom(page.body)} />
 */
export function DocumentStatus({ room }: { room: Shown }) {
    return (
        <View className="min-h-5" testID="document-status">
            <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
                {statusText(room)}
            </Text>
        </View>
    )
}

function statusText({ status, isUnsaved }: Shown): string {
    if (status === 'offline') return isUnsaved ? 'Offline. Not saved yet' : 'Offline'
    if (status === 'readOnly') {
        const text = 'You can read this document, but not change it'
        return isUnsaved ? `${text}. Your last changes are not saved` : text
    }
    if (status === 'refused') return 'The server did not accept your changes. They are not saved'
    if (status === 'closed') return 'This document is not available now'
    return isUnsaved ? 'Not saved yet' : ''
}
