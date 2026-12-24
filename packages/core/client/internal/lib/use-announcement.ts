import { useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/**
 * Says a text to a screen reader, for news that only shows on the screen. Render `<Announcement {...announcement} />` from
 * the start, also before there is a text.
 */
export function useAnnouncement() {
    const [announcement, setAnnouncement] = useState({ count: 0, text: '' })
    const announce = (text: string): void => {
        if (Platform.OS === 'web') {
            setAnnouncement(({ count }) => ({ count: count + 1, text }))
            return
        }
        // In the queue: the focus can move too, and VoiceOver reads the name of the control
        AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true })
    }
    return { announcement, announce }
}
