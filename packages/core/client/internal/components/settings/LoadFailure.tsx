import { LoadingState } from '@tinycld/core/client/components/LoadingState'
import { useIsAfter } from '@tinycld/core/client/internal/lib/use-is-after'
import { useTouchTarget } from '@tinycld/core/client/internal/lib/use-touch-target'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { type ReactNode, useState } from 'react'
import { Text, View } from 'react-native'

interface LoadFailureProps {
    testID: string
    /** What the user does not get: one setting or one value of a page that works, the page, or the text of a help topic. */
    what?: 'setting' | 'value' | 'page' | 'topic'
    /** The sentence, when it is about another thing. */
    text?: string
    isVisible: boolean
    /** Reads again, such as `retry` of `useUserPreference`. */
    onRetry: () => void
}

/** Tells why the choices of a setting are disabled, or why a page is empty: the app could not read a value. */
export function LoadFailure(props: LoadFailureProps) {
    const { testID, what = 'setting', isVisible, onRetry } = props
    const { text = `This ${what} did not load.` } = props
    const touchTarget = useTouchTarget()
    if (!isVisible) return null
    return (
        <View
            testID={testID}
            className="w-full max-w-[640px] flex-row items-center gap-3 self-center px-4 py-3"
        >
            <Text accessibilityRole="alert" className="flex-1 text-sm text-foreground">
                {text}
            </Text>
            <Button variant="outline" size="sm" className={touchTarget} onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </View>
    )
}

/** With no answer from the server there is no error for a long time, so the page says it itself. */
export const LATE_MS = 5_000

type LoadingOrFailureProps = Omit<LoadFailureProps, 'isVisible'> & {
    isError: boolean
    /** Shows only with the failure, above it: a heading. */
    above?: ReactNode
    /** Shows only with the failure, below it: another way for the user. */
    below?: ReactNode
}

/** What shows until a read has its answer. After an error, and when no answer comes, the user can try again. */
export function LoadingOrFailure(props: LoadingOrFailureProps) {
    const { isError, onRetry, above, below, ...rest } = props
    const [tries, setTries] = useState(0)
    const tryAgain = () => {
        setTries(tries + 1)
        onRetry()
    }
    const failure = (
        <>
            {above}
            <LoadFailure {...rest} isVisible onRetry={tryAgain} />
            {below}
        </>
    )
    if (isError) return failure
    // The key gives each try its own time to wait
    return <LoadingUntilLate key={tries}>{failure}</LoadingUntilLate>
}

function LoadingUntilLate({ children }: { children: ReactNode }) {
    const isLate = useIsAfter(LATE_MS)
    return isLate ? children : <LoadingState />
}
