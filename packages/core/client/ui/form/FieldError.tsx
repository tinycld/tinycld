import { useAlert } from '@tinycld/core/client/internal/lib/use-alert'
import { Text } from 'react-native'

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
    const alert = useAlert(message)
    if (!message) return null
    return (
        <Text
            nativeID={id}
            {...alert}
            className={`text-xs text-danger ${className}`}
            testID={testID}
        >
            {message}
        </Text>
    )
}
