import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import { TextLink } from '@tinycld/core/client/internal/components/connect/TextLink'
import { secondStep } from '@tinycld/core/client/internal/lib/second-step'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useAuth } from '@tinycld/core/client/lib/auth'
import { TextInput } from '@tinycld/core/client/ui/form'
import {
    recoveryCodeSchema,
    totpCodeSchema,
} from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useState } from 'react'
import { View } from 'react-native'

/** The code after the password. The server takes a code of the authenticator app, or a recovery code. */
export function MfaStep() {
    const { logout } = useAuth({ throwIfAnon: false })
    const [isRecovery, setIsRecovery] = useState(false)
    return (
        <PreAuthCard
            testID="mfa-step"
            title="Two-step verification"
            description="Your password is correct. Confirm it is you to finish signing in."
        >
            <TotpForm isVisible={!isRecovery} />
            <RecoveryForm isVisible={isRecovery} />
            <View className="mt-5 flex-row justify-around">
                <TextLink
                    testID="mfa-switch"
                    label={isRecovery ? 'Use the authenticator app' : 'Use a recovery code'}
                    onPress={() => setIsRecovery(!isRecovery)}
                />
                <TextLink testID="mfa-back" label="Back to sign in" onPress={logout} />
            </View>
        </PreAuthCard>
    )
}

function TotpForm({ isVisible }: { isVisible: boolean }) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: totpCodeSchema,
        defaultValues: { code: '' },
        operation: 'verify a code',
        save: ({ code }) => secondStep(auth => auth.verifyMfa({ code })),
    })
    if (!isVisible) return null
    const submitWhenComplete = (text: string) => {
        if (totpCodeSchema.safeParse({ code: text }).success) submit()
    }
    return (
        <>
            <FormMessage testID="mfa-error" text={error} />
            <TextInput
                control={control}
                name="code"
                testID="mfa-code"
                label="Code from your authenticator app"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                autoFocus
                maxLength={7}
                onValueChange={submitWhenComplete}
                onSubmitEditing={submit}
            />
            <SubmitButton testID="mfa-submit" label="Verify" isBusy={isBusy} onPress={submit} />
        </>
    )
}

function RecoveryForm({ isVisible }: { isVisible: boolean }) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: recoveryCodeSchema,
        defaultValues: { recoveryCode: '' },
        operation: 'verify a recovery code',
        save: ({ recoveryCode }) => secondStep(auth => auth.verifyMfa({ recoveryCode })),
    })
    if (!isVisible) return null
    return (
        <>
            <FormMessage testID="mfa-error" text={error} />
            <TextInput
                control={control}
                name="recoveryCode"
                testID="mfa-recovery-code"
                label="Recovery code"
                hint="Each recovery code works one time."
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                onSubmitEditing={submit}
            />
            <SubmitButton
                testID="mfa-recovery-submit"
                label="Verify"
                isBusy={isBusy}
                onPress={submit}
            />
        </>
    )
}
