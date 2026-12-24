import type { Recovery } from '@tinycld/core/client/internal/lib/search/load-recovery'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

export interface Failure {
    text: string
    recovery: Recovery
}

/** Says that some code of the search did not load, with the button that helps. */
export function SearchFailure({ failure }: { failure: Failure | null }) {
    const touchTarget = useTouchTarget()
    if (failure === null) return null
    const { text, recovery } = failure
    return (
        <View className="flex-row items-center gap-3 px-4 py-3">
            <Text accessibilityRole="alert" className="flex-1 text-sm text-foreground">
                {text}
            </Text>
            <Button variant="outline" size="sm" className={touchTarget} onPress={recovery.run}>
                <ButtonText>{recovery.label}</ButtonText>
            </Button>
        </View>
    )
}
