import { ContentHeading } from '@tinycld/core/client/components/ContentHeading'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import { TextLink } from '@tinycld/core/client/internal/components/connect/TextLink'
import { TotpSetupPanel } from '@tinycld/core/client/internal/components/settings/security/TotpSetupPanel'
import {
    confirmEnrolment,
    leaveEnrolment,
    newEnrolmentSecret,
} from '@tinycld/core/client/internal/lib/stores/enrolment-store'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { View } from 'react-native'

function useNewSecret() {
    const start = useMutation({
        mutationFn: newEnrolmentSecret,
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
    const leave = () => {
        leaveEnrolment()
        logout()
    }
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
                <TextLink testID="enroll-back" label="Back to sign in" onPress={leave} />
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
    return (
        <View className="gap-3">
            {/* The button that the user pressed is gone */}
            <ContentHeading aria-level={2} className="text-base font-semibold text-foreground">
                Set up an authenticator app
            </ContentHeading>
            <TotpSetupPanel setup={setup} onConfirm={confirmEnrolment} />
        </View>
    )
}
