import { useEffect } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

// A browser speaks an element with the role `alert` by itself. With a live region too, some screen readers speak it
// twice. Android does nothing for the role, and needs the live region.
/** The live region of a text with the role `alert`. */
export const ALERT_LIVE_REGION = Platform.OS === 'android' ? 'polite' : undefined

/** iOS has no live regions, so the app gives each new text to VoiceOver itself. */
export function useIosAnnouncement(message: string | undefined) {
    useEffect(() => {
        if (Platform.OS !== 'ios' || !message) return
        // Many texts can show at the same time: in the queue, one does not stop the other
        AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true })
    }, [message])
}
