import { Button, ButtonSpinner, ButtonText } from '@tinycld/core/client/ui/button'

interface SubmitButtonProps {
    label: string
    isBusy: boolean
    onPress: () => void
    testID?: string
}

/**
 * The button of a form before the sign-in. Not `ServerActionButton`: there is no connection yet that could say if the
 * server can be reached, and the answer to the request says it on the form.
 */
export function SubmitButton({ label, isBusy, onPress, testID }: SubmitButtonProps) {
    return (
        <Button
            testID={testID}
            className="mt-2 w-full"
            size="lg"
            onPress={onPress}
            isDisabled={isBusy}
        >
            <BusySpinner isVisible={isBusy} />
            <ButtonText>{label}</ButtonText>
        </Button>
    )
}

function BusySpinner({ isVisible }: { isVisible: boolean }) {
    if (!isVisible) return null
    return <ButtonSpinner className="text-primary-foreground" />
}
