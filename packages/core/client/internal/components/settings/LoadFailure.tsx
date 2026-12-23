import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface LoadFailureProps {
    testID: string
    /** What the user does not get: one setting of a page that works, the page, or the text of a help topic. */
    what?: 'setting' | 'page' | 'topic'
    isVisible: boolean
    /** Reads again, such as `retry` of `useUserPreference`. */
    onRetry: () => void
}

/** Tells why the choices of a setting are disabled, or why a page is empty: the app could not read a value. */
export function LoadFailure({ testID, what = 'setting', isVisible, onRetry }: LoadFailureProps) {
    if (!isVisible) return null
    return (
        <View
            testID={testID}
            className="w-full max-w-[640px] flex-row items-center gap-3 self-center px-4 py-3"
        >
            <Text accessibilityRole="alert" className="flex-1 text-sm text-foreground">
                {`This ${what} did not load.`}
            </Text>
            <Button variant="outline" size="sm" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}
