import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface PreferenceFailureProps {
    testID: string
    isVisible: boolean
    /** `retry` of `useUserPreference`. */
    onRetry: () => void
}

/** Tells why the choices of a setting are disabled: the app could not read the current one. */
export function PreferenceFailure({ testID, isVisible, onRetry }: PreferenceFailureProps) {
    if (!isVisible) return null
    return (
        <View testID={testID} className="flex-row items-center gap-3 px-4 py-3">
            <Text accessibilityRole="alert" className="flex-1 text-sm text-foreground">
                This setting did not load.
            </Text>
            <Button variant="outline" size="sm" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}
