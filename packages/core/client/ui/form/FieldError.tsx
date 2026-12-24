import { useEffect } from 'react'
import { AccessibilityInfo, Platform, Text } from 'react-native'

interface FieldErrorProps {
    message: string | undefined
    /** The id that the input has in `invalidA11y`. */
    id?: string
    testID?: string
    /** `mt-1` where the parent has no gap. */
    className?: string
}

// A browser speaks an element with the role `alert` by itself. With a live region too, some screen readers speak it
// twice. Android does nothing for the role, and needs the live region.
const LIVE_REGION = Platform.OS === 'android' ? 'polite' : undefined

/** iOS has no live regions, so the app gives each new text to VoiceOver itself. */
function useIosAnnouncement(message: string | undefined) {
    useEffect(() => {
        if (Platform.OS !== 'ios' || !message) return
        // A save can show many errors at the same time: in the queue, one does not stop the other
        AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true })
    }, [message])
}

/**
 * The error of one field, which a screen reader speaks when it shows. Render it also while there is no error: iOS
 * speaks a text that is new for this component.
 */
export function FieldError({ message, id, testID, className = '' }: FieldErrorProps) {
    useIosAnnouncement(message)
    if (!message) return null
    return (
        <Text
            nativeID={id}
            accessibilityRole="alert"
            accessibilityLiveRegion={LIVE_REGION}
            className={`text-xs text-danger ${className}`}
            testID={testID}
        >
            {message}
        </Text>
    )
}
