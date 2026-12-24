import { Platform, Text } from 'react-native'

interface MoveAnnouncementProps {
    count: number
    text: string
}

/**
 * Says the new place of a row to a screen reader: the `announcement` of `useRowMoves`. Render it also with no text: a
 * screen reader can miss a live region that comes with its text in it.
 */
export function MoveAnnouncement({ count, text }: MoveAnnouncementProps) {
    // On native, `useRowMoves` gives the text to the screen reader itself
    if (Platform.OS !== 'web') return null
    return (
        <Text accessibilityLiveRegion="polite" className="sr-only">
            {/* A new element for each move: the same text again is no change, and a screen reader is silent */}
            <Text key={count}>{text}</Text>
        </Text>
    )
}
