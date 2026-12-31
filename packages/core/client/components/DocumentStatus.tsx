import { Announcement } from '@tinycld/core/client/internal/components/Announcement'
import { useAnnouncement } from '@tinycld/core/client/internal/lib/use-announcement'
import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'
import { useEffect, useRef } from 'react'
import { Text, View } from 'react-native'

type Shown = Pick<DocumentRoom, 'status' | 'isUnsaved'>

/**
 * What a person must know about a live document: that an edit is not saved, that the server is away, or that they cannot
 * change it. It is empty while there is nothing to know. It keeps its place, so that the page does not move. A screen
 * reader says each new text.
 *
 *     <DocumentStatus room={useDocumentRoom(page.body)} />
 */
export function DocumentStatus({ room }: { room: Shown }) {
    const text = statusText(room)
    const announcement = useSaid(text)
    return (
        <View className="min-h-5">
            <Text testID="document-status" className="text-sm text-muted-foreground">
                {text}
            </Text>
            <Announcement {...announcement} />
        </View>
    )
}

// iOS has no live regions, so the text goes to the screen reader as an announcement
function useSaid(text: string) {
    const { announcement, announce } = useAnnouncement()
    const said = useRef('')
    useEffect(() => {
        if (said.current === text) return
        said.current = text
        announce(text)
    })
    return announcement
}

// Each text fits one line of a phone
function statusText({ status, isUnsaved }: Shown): string {
    if (status === 'offline') return isUnsaved ? 'Offline. Not saved yet' : 'Offline'
    if (status === 'readOnly') {
        return isUnsaved
            ? 'Read only. Your last changes are not saved'
            : 'You can only read this document'
    }
    if (status === 'refused') return 'Your changes were refused and are not saved'
    if (status === 'closed') {
        return isUnsaved
            ? 'Document closed. Your last changes are not saved'
            : 'This document is not available now'
    }
    return isUnsaved ? 'Not saved yet' : ''
}
