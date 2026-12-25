import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { Text, View } from 'react-native'

export interface StateAction {
    label: string
    testID: string
    onPress: () => void
}

interface MessageBodyProps {
    isVisible: boolean
    testID: string
    message: string
    action?: StateAction
}

/** A state with a message and at most one action, drawn in place of the content. */
export function MessageBody({ isVisible, testID, message, action }: MessageBodyProps) {
    if (!isVisible) return null
    return (
        <View testID={testID} accessibilityRole="alert" className="items-center gap-3 p-6">
            <Text
                testID={`${testID}-message`}
                className="text-center text-base font-medium text-foreground"
            >
                {message}
            </Text>
            <ActionButton action={action} />
        </View>
    )
}

function ActionButton({ action }: { action?: StateAction }) {
    if (!action) return null
    return (
        <Button testID={action.testID} variant="outline" size="sm" onPress={action.onPress}>
            <ButtonText>{action.label}</ButtonText>
        </Button>
    )
}
