import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { InvalidLinkCard } from '@tinycld/core/components/connect/InvalidLinkCard'
import { NewPasswordFields } from '@tinycld/core/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/components/connect/SubmitButton'
import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import { signInStep } from '@tinycld/core/lib/auth'
import { forgetLinkToken, linkToken } from '@tinycld/core/lib/link-token'
import { newPasswordSchema } from '@tinycld/core/lib/sign-in-schemas'
import { useSignInNoticeStore } from '@tinycld/core/lib/stores/sign-in-notice-store'
import { useAuthForm } from '@tinycld/core/lib/use-auth-form'
import { router } from 'one'
import { useState } from 'react'

export default function ResetPassword() {
    const [token] = useState(() => linkToken('/a/reset-password'))
    return (
        <>
            <DocumentTitle title="Reset password" includeOrg={false} />
            <ResetPasswordBody token={token} />
        </>
    )
}

function ResetPasswordBody({ token }: { token: string | null }) {
    if (token === null) return <InvalidLinkCard help="Ask for a new one on the sign-in page." />
    return <ResetForm token={token} />
}

// The server signs nobody in with a reset, so the user types the new password one time
function openSignIn(): void {
    forgetLinkToken()
    useSignInNoticeStore.getState().setNotice('Your new password is set. Sign in with it.')
    router.replace('/')
}

function ResetForm({ token }: { token: string }) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: newPasswordSchema,
        defaultValues: { password: '', confirmPassword: '' },
        operation: 'reset a password',
        save: ({ password }) => signInStep(auth => auth.confirmPasswordReset(token, password)),
        onSaved: openSignIn,
    })
    return (
        <PreAuthCard
            title="Choose a new password"
            description="Enter a new password for your account. Then sign in with it."
        >
            <FormMessage testID="reset-error" text={error} />
            <NewPasswordFields
                control={control}
                label="New password"
                isBusy={isBusy}
                onSubmit={submit}
            />
            <SubmitButton
                testID="password-submit"
                label="Reset password"
                isBusy={isBusy}
                onPress={submit}
            />
        </PreAuthCard>
    )
}
