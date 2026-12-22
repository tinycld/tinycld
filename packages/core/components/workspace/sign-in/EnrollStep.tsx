import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/components/connect/SubmitButton'
import { TextLink } from '@tinycld/core/components/connect/TextLink'
import { TotpSetupPanel } from '@tinycld/core/components/settings/security/TotpSetupPanel'
import { useAuth } from '@tinycld/core/lib/auth'
import { errorToString } from '@tinycld/core/lib/errors'
import { useMutation } from '@tinycld/core/lib/mutations'
import { secondStep } from '@tinycld/core/lib/second-step'
import { confirmEnrolment } from '@tinycld/core/lib/stores/enrolment-store'
import { View } from 'react-native'

function useNewSecret() {
    const start = useMutation({
        mutationFn: () => secondStep(auth => auth.startMfaEnrol()),
        // The message is below the button
        onError: () => {},
    })
    return {
        setup: start.data ?? null,
        isStarting: start.isPending,
        error: start.error ? errorToString(start.error) : null,
        start: () => start.mutate(),
    }
}

/** The organization requires a second factor, and this user has none yet. Its first code ends the sign-in. */
export function EnrollStep() {
    const { logout } = useAuth({ throwIfAnon: false })
    const { setup, isStarting, error, start } = useNewSecret()
    return (
        <PreAuthCard
            testID="enroll-step"
            title="Set up two-step verification"
            description="Your organization requires a second step when you sign in. Set one up now to continue."
        >
            <FormMessage text={error} />
            <StartButton isVisible={setup === null} isStarting={isStarting} onPress={start} />
            <SetupPanel setup={setup} />
            <View className="mt-5 items-center">
                <TextLink testID="enroll-back" label="Back to sign in" onPress={logout} />
            </View>
        </PreAuthCard>
    )
}

interface StartButtonProps {
    isVisible: boolean
    isStarting: boolean
    onPress: () => void
}

function StartButton({ isVisible, isStarting, onPress }: StartButtonProps) {
    if (!isVisible) return null
    return (
        <SubmitButton
            testID="enroll-totp"
            label="Use an authenticator app"
            isBusy={isStarting}
            onPress={onPress}
        />
    )
}

function SetupPanel({ setup }: { setup: { secret: string; otpauthUrl: string } | null }) {
    if (setup === null) return null
    return <TotpSetupPanel setup={setup} onConfirm={confirmEnrolment} />
}
