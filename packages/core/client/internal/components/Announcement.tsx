import { Platform, Text } from 'react-native'

interface AnnouncementProps {
    count: number
    text: string
}

/**
 * Says a text to a screen reader: the `announcement` of `useAnnouncement`. Render it also with no text: a screen reader can
 * miss a live region that comes with its text in it.
 */
export function Announcement({ count, text }: AnnouncementProps) {
    // On native, `useAnnouncement` gives the text to the screen reader itself
    if (Platform.OS !== 'web') return null
    return (
        <Text accessibilityLiveRegion="polite" className="sr-only">
            {/* A new element each time: the same text again is no change, and a screen reader is silent */}
            <Text key={count}>{text}</Text>
        </Text>
    )
}
