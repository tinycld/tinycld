import type { DocumentRoom } from '@tinycld/core/client/lib/realtime/types'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

/** An edit that the server has after this time is no news. So the text does not flash while a person types. */
const UNSAVED_SHOWS_AFTER_MS = 1_000

type Shown = Pick<DocumentRoom, 'status' | 'isSaved'>

/**
 * What a person must know about a live document: that an edit is not saved, that the server is away, or that they cannot
 * change it. It is empty while all is saved. It keeps its place, so that the page does not move.
 *
 *     <DocumentStatus room={useDocumentRoom(page.body)} />
 */
export function DocumentStatus({ room }: { room: Shown }) {
    const isLate = useHasLasted(!room.isSaved, UNSAVED_SHOWS_AFTER_MS)
    return (
        <View className="min-h-5" testID="document-status">
            <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
                {statusText(room, isLate)}
            </Text>
        </View>
    )
}

function statusText({ status, isSaved }: Shown, isLate: boolean): string {
    if (status === 'offline') return isSaved ? 'Offline' : 'Offline. Not saved yet'
    if (status === 'readOnly') {
        const text = 'You can read this document, but not change it'
        return isSaved ? text : `${text}. Your last changes are not saved`
    }
    if (status === 'refused') return 'The server did not accept your changes. They are not saved'
    if (status === 'closed') return 'This document is not available now'
    return isLate ? 'Not saved yet' : ''
}

/** True when `isOn` was true for `ms` with no break. */
function useHasLasted(isOn: boolean, ms: number): boolean {
    const [hasLasted, setHasLasted] = useState(false)
    useEffect(() => {
        if (!isOn) return
        const timer = setTimeout(() => setHasLasted(true), ms)
        return () => {
            clearTimeout(timer)
            setHasLasted(false)
        }
    }, [isOn, ms])
    return isOn && hasLasted
}
