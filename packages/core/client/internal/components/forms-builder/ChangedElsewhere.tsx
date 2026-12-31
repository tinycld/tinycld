import { useFingerTarget } from '@tinycld/core/client/internal/lib/use-finger-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

interface ChangedElsewhereProps {
    isVisible: boolean
    onReload: () => void
}

export function ChangedElsewhere({ isVisible, onReload }: ChangedElsewhereProps) {
    const target = useFingerTarget()
    if (!isVisible) return null
    return (
        <View
            className="flex-row items-center gap-3 bg-surface-secondary border border-border rounded-md px-3 py-2 mb-2"
            testID="form-changed-elsewhere"
        >
            <Text className="text-foreground text-sm flex-1">
                This form was changed elsewhere. Reload to see it.
            </Text>
            <Button
                variant="outline"
                size="sm"
                className={target}
                onPress={onReload}
                testID="form-reload"
            >
                <ButtonText>Reload</ButtonText>
            </Button>
        </View>
    )
}
