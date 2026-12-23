import { Platform, Text } from 'react-native'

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

/** The error of one field, which a screen reader speaks when it shows. */
export function FieldError({ message, id, testID, className = '' }: FieldErrorProps) {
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
