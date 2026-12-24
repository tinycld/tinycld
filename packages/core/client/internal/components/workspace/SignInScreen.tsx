import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { OrgLogo } from '@tinycld/core/client/components/OrgLogo'
import { ChangeServerLink } from '@tinycld/core/client/internal/components/ChangeServerLink'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { ReviewModeHints } from '@tinycld/core/client/internal/components/connect/ReviewModeHints'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import { TextLink } from '@tinycld/core/client/internal/components/connect/TextLink'
import {
    useSignInNotice,
    useSignInNoticeStore,
} from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/client/internal/lib/use-server-address'
import { signInStep, useAuth } from '@tinycld/core/client/lib/auth'
import { type OrgBranding, useOrgInfo } from '@tinycld/core/client/lib/use-org-info'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { TextInput } from '@tinycld/core/client/ui/form'
import { loginSchema, resetRequestSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { useState } from 'react'
import { Text, View } from 'react-native'

export function SignInScreen() {
    const [isReset, setIsReset] = useState(false)
    if (isReset) return <ResetRequestCard onBack={() => setIsReset(false)} />
    return <SignInCard onForgotPassword={() => setIsReset(true)} />
}

function useSignInForm() {
    const { login } = useAuth({ throwIfAnon: false })
    const clearNotice = useSignInNoticeStore(state => state.clear)
    const { setValue, ...form } = useAuthForm({
        schema: loginSchema,
        defaultValues: { identifier: '', password: '' },
        operation: 'sign in',
        // After a success the gate shows the app, or the second step, in place of this form
        save: async ({ identifier, password }) => {
            const { error } = await login(identifier, password)
            if (error !== null) throw new UserError(error)
        },
        // The notice told why this sign-in was necessary. It must not come back with a later one.
        onSaved: clearNotice,
    })
    const prefill = (identifier: string, password: string) => {
        setValue('identifier', identifier)
        setValue('password', password)
    }
    return { ...form, prefill }
}

function SignInCard({ onForgotPassword }: { onForgotPassword: () => void }) {
    const { control, submit, prefill, isBusy, error } = useSignInForm()
    const notice = useSignInNotice()
    const isUrgent = useSignInNoticeStore(state => state.isUrgent)
    const host = useServerHost()
    return (
        <PreAuthCard title="Sign in" host={host}>
            <DocumentTitle title="Sign in" />
            <SignInOrg />
            <FormMessage
                testID="sign-in-notice"
                tone="info"
                role={isUrgent ? 'alert' : 'status'}
                text={notice}
            />
            <FormMessage testID="sign-in-error" text={error} />
            <TextInput
                control={control}
                name="identifier"
                label="Email"
                placeholder="alice@company.com"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                textContentType="username"
                keyboardType="email-address"
                editable={!isBusy}
            />
            <TextInput
                control={control}
                name="password"
                testID="login-password"
                label="Password"
                placeholder="Password"
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
                textContentType="password"
                editable={!isBusy}
                onSubmitEditing={submit}
            />
            <SubmitButton testID="login-submit" label="Sign in" isBusy={isBusy} onPress={submit} />
            <ReviewModeHints onPrefill={prefill} />
            <View className="mt-5 flex-row justify-around">
                <TextLink
                    testID="forgot-password-link"
                    label="Forgot password?"
                    onPress={onForgotPassword}
                />
                <ChangeServerLink />
            </View>
        </PreAuthCard>
    )
}

const NO_ORG = 'Use your account on this server.'

/**
 * The line before the form. Its height is the same before the answer, after it and with no answer, because the form must
 * not move under the finger of the user. The name is a text of the server, so it looks less important than the host.
 */
function SignInOrg() {
    const { org, isPending } = useOrgInfo()
    const text = org === null && !isPending ? NO_ORG : org?.name
    return (
        <View testID="sign-in-org" className="mb-5 h-11 flex-row items-center gap-3">
            <SignInLogo org={org} />
            <Text numberOfLines={2} className="flex-1 text-sm text-muted-foreground">
                {text}
            </Text>
        </View>
    )
}

function SignInLogo({ org }: { org: OrgBranding | null }) {
    if (org === null) return null
    return (
        // The text beside the logo is its name
        <View aria-hidden={org.name !== ''}>
            <OrgLogo org={org} size={44} />
        </View>
    )
}

const RESET_SENT = "If an account exists for that email, we've sent a reset link. Check your inbox."

function ResetRequestCard({ onBack }: { onBack: () => void }) {
    // The server gives the same answer for each address, so the message must also be the same
    const [isSent, setIsSent] = useState(false)
    const host = useServerHost()
    return (
        <PreAuthCard
            title="Reset password"
            description={`Enter the email of your account on ${host}, and we'll send you a reset link`}
        >
            <FormMessage testID="reset-sent" tone="plain" text={isSent ? RESET_SENT : null} />
            <ResetRequestForm isVisible={!isSent} onSent={() => setIsSent(true)} />
            <View className="mt-5 items-center">
                <TextLink testID="reset-back" label="Back to sign in" onPress={onBack} />
            </View>
        </PreAuthCard>
    )
}

function ResetRequestForm({ isVisible, onSent }: { isVisible: boolean; onSent: () => void }) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: resetRequestSchema,
        defaultValues: { email: '' },
        operation: 'ask for a password reset',
        save: ({ email }) => signInStep(auth => auth.requestPasswordReset(email)),
        onSaved: onSent,
    })
    if (!isVisible) return null
    return (
        <>
            <FormMessage testID="reset-error" text={error} />
            <TextInput
                control={control}
                name="email"
                testID="reset-email"
                label="Email"
                placeholder="alice@company.com"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                editable={!isBusy}
                onSubmitEditing={submit}
            />
            <SubmitButton
                testID="reset-submit"
                label="Send reset link"
                isBusy={isBusy}
                onPress={submit}
            />
        </>
    )
}
