import { useEffect } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/**
 * The props of an element with a new error, so that a screen reader speaks it. A browser speaks an element with the role
 * `alert` by itself. With a live region too, some screen readers speak it twice. Android does nothing for the role, and
 * needs the live region. iOS has no live regions, so the app gives each new text to VoiceOver itself.
 */
export function useAlert(text: string | undefined) {
    useEffect(() => {
        if (Platform.OS !== 'ios' || !text) return
        // A save can show many errors at the same time: in the queue, one does not stop the other
        AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
    }, [text])
    return {
        accessibilityRole: 'alert',
        accessibilityLiveRegion: Platform.OS === 'android' ? 'polite' : undefined,
    } as const
}
