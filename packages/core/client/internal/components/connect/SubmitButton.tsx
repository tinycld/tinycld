import { useSignInWaiting } from '@tinycld/core/client/lib/auth'
import { Button, ButtonSpinner, ButtonText } from '@tinycld/core/client/ui/button'

interface SubmitButtonProps {
    label: string
    isBusy: boolean
    onPress: () => void
    testID?: string
    /** The press signs in, so the button says when the sign-in waits for an earlier one. */
    isSignIn?: boolean
}

const WAITING = 'Waiting for an earlier request…'

function useShownLabel(label: string, isSignIn: boolean): string {
    const isWaiting = useSignInWaiting()
    return isSignIn && isWaiting ? WAITING : label
}

/**
 * The button of a form before the sign-in. Not `ServerActionButton`: there is no connection yet that could say if the
 * server can be reached, and the answer to the request says it on the form.
 */
export function SubmitButton({
    label,
    isBusy,
    onPress,
    testID,
    isSignIn = false,
}: SubmitButtonProps) {
    const shownLabel = useShownLabel(label, isSignIn)
    return (
        <Button
            testID={testID}
            // 44 px for a finger
            className="mt-2 min-h-11 w-full"
            size="lg"
            onPress={onPress}
            isDisabled={isBusy}
        >
            <BusySpinner isVisible={isBusy} />
            <ButtonText>{shownLabel}</ButtonText>
        </Button>
    )
}

function BusySpinner({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <ButtonSpinner />
}
