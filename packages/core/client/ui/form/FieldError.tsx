import { Text } from 'react-native'
import { ALERT_LIVE_REGION, useIosAnnouncement } from './announced-text'

interface FieldErrorProps {
    message: string | undefined
    /** The id that the input has in `invalidA11y`. */
    id?: string
    testID?: string
    /** `mt-1` where the parent has no gap. */
    className?: string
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
            accessibilityLiveRegion={ALERT_LIVE_REGION}
            className={`text-xs text-danger ${className}`}
            testID={testID}
        >
            {message}
        </Text>
    )
}
