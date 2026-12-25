import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { ContinueButton } from '@tinycld/core/client/internal/components/connect/ContinueButton'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { InvalidLinkCard } from '@tinycld/core/client/internal/components/connect/InvalidLinkCard'
import { NewPasswordFields } from '@tinycld/core/client/internal/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SignedInNote } from '@tinycld/core/client/internal/components/connect/SignedInNote'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import {
    TokenLinkPage,
    type TokenLinkProps,
} from '@tinycld/core/client/internal/components/connect/TokenLinkPage'
import { WithSession } from '@tinycld/core/client/internal/components/WithSession'
import { finishLink } from '@tinycld/core/client/internal/lib/link-token'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/client/internal/lib/use-server-address'
import { signInStep, useAuth } from '@tinycld/core/client/lib/auth'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { Button, ButtonText } from '@tinycld/core/client/ui/button'
import { newPasswordSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useState } from 'react'
import { View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

export default function ResetPassword() {
    return (
        <WithSession>
            <DocumentTitle title="Reset password" includeOrg={false} />
            <TokenLinkPage page="/a/reset-password" Content={ResetPasswordBody} />
        </WithSession>
    )
}

function ResetPasswordBody({ token, linkNumber }: TokenLinkProps) {
    const [isSet, setIsSet] = useState(false)
    const { user } = useAuth({ throwIfAnon: false })
    if (token === null) return <InvalidLinkCard help="Ask for a new one on the sign-in page." />
    if (isSet) return <PasswordSetCard />
    const finish = () => {
        if (!finishLink(linkNumber)) return
        // The link can be for another account than the one of the open app, so nobody is signed out without a question
        if (user === null) openSignIn()
        else setIsSet(true)
    }
    return <ResetForm token={token} onSaved={finish} />
}

// The server signs nobody in with a reset, so the user types the new password one time
function openSignIn(): void {
    useSignInNoticeStore.getState().setNotice('Your new password is set. Sign in with it.')
    openPage('/', { action: 'replace' })
}

function ResetForm({ token, onSaved }: { token: string; onSaved: () => void }) {
    const host = useServerHost()
    const { control, submit, isBusy, error } = useAuthForm({
        schema: newPasswordSchema,
        defaultValues: { password: '', confirmPassword: '' },
        operation: 'reset a password',
        save: ({ password }) => signInStep(auth => auth.confirmPasswordReset(token, password)),
        onSaved,
    })
    return (
        <PreAuthCard
            title="Choose a new password"
            host={host}
            description="Enter a new password for your account. Then sign in with it."
        >
            <SignedInNote testID="reset-signed-in" effect="This link can be for another account." />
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

/** After a reset while a user is signed in. The server can end that session too, and then only the sign-in is left. */
function PasswordSetCard() {
    const host = useServerHost()
    const { user, logout } = useAuth({ throwIfAnon: false })
    const signInAgain = () => {
        if (user !== null) logout()
        openSignIn()
    }
    return (
        <PreAuthCard testID="password-set" title="The new password is set" host={host}>
            <View className="mt-3 gap-3">
                <ContinueAsUser isVisible={user !== null} />
                <Button
                    testID="password-set-sign-in"
                    size="lg"
                    variant="outline"
                    className="w-full px-3"
                    onPress={signInAgain}
                >
                    <ButtonText>
                        {user === null
                            ? 'Sign in with the new password'
                            : 'Sign out and sign in with the new password'}
                    </ButtonText>
                </Button>
            </View>
        </PreAuthCard>
    )
}

// With nobody signed in, the button for the sign-in is there already
const ContinueAsUser = ({ isVisible }: { isVisible: boolean }) =>
    isVisible ? <ContinueButton /> : null
