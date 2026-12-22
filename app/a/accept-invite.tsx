import type { InviteView } from '@ferrobase/client/auth'
import { useQuery } from '@tanstack/react-query'
import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { InvalidLinkCard } from '@tinycld/core/components/connect/InvalidLinkCard'
import { NewPasswordFields } from '@tinycld/core/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/components/connect/SubmitButton'
import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import { StartingScreen } from '@tinycld/core/components/workspace/sign-in/StartScreens'
import { SignInError, signInStep } from '@tinycld/core/lib/auth'
import { forgetLinkToken, linkToken } from '@tinycld/core/lib/link-token'
import { acceptInviteSchema } from '@tinycld/core/lib/sign-in-schemas'
import { useAuthForm } from '@tinycld/core/lib/use-auth-form'
import { Button, ButtonText } from '@tinycld/core/ui/button'
import { TextInput } from '@tinycld/core/ui/form'
import { router } from 'one'
import { useState } from 'react'

/** The invite of `token`. Null when the server does not know the token, or not any more. */
async function inspectInvite(token: string): Promise<InviteView | null> {
    try {
        return await signInStep(auth => auth.inspectInvite(token))
    } catch (error) {
        if (error instanceof SignInError && error.code === 'invalid_token') return null
        throw error
    }
}

function useInvite(token: string | null) {
    return useQuery({
        // The token is not in the key: the log gets keys. One page load has one token.
        queryKey: ['invite'],
        queryFn: () => (token === null ? null : inspectInvite(token)),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
        retry: false,
    })
}

export default function AcceptInvite() {
    const [token] = useState(() => linkToken('/a/accept-invite'))
    const { data: invite, error, isPending, refetch } = useInvite(token)
    return (
        <>
            <DocumentTitle title="Accept invite" includeOrg={false} />
            <AcceptInviteBody
                token={token}
                invite={invite}
                error={error}
                isPending={isPending}
                onRetry={() => void refetch()}
            />
        </>
    )
}

interface BodyProps {
    token: string | null
    invite: InviteView | null | undefined
    error: Error | null
    isPending: boolean
    onRetry: () => void
}

function AcceptInviteBody({ token, invite, error, isPending, onRetry }: BodyProps) {
    if (isPending) return <StartingScreen />
    if (token !== null && invite) return <AcceptForm token={token} invite={invite} />
    if (error !== null) return <LoadErrorCard message={error.message} onRetry={onRetry} />
    return <InvalidLinkCard help="Ask the person who invited you for a new link." />
}

function LoadErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <PreAuthCard title="The invitation did not load">
            <FormMessage text={message} />
            <Button size="lg" className="w-full" onPress={onRetry}>
                <ButtonText>Try again</ButtonText>
            </Button>
        </PreAuthCard>
    )
}

function AcceptForm({ token, invite }: { token: string; invite: InviteView }) {
    const { control, submit, isBusy, error } = useAuthForm({
        schema: acceptInviteSchema,
        defaultValues: { name: invite.name, password: '', confirmPassword: '' },
        operation: 'accept an invite',
        save: ({ name, password }) => signInStep(auth => auth.acceptInvite(token, name, password)),
        // The gate shows the app, or the setup of the second factor that the organization requires
        onSaved: () => {
            forgetLinkToken()
            router.replace('/')
        },
    })
    return (
        <PreAuthCard
            title="You're invited"
            description={`Choose a password for ${invite.email ?? invite.username ?? 'your account'} to finish setting up your account.`}
        >
            <FormMessage testID="invite-error" text={error} />
            <TextInput
                control={control}
                name="name"
                label="Name"
                placeholder="Your name"
                autoComplete="name"
                textContentType="name"
                editable={!isBusy}
            />
            <NewPasswordFields control={control} isBusy={isBusy} onSubmit={submit} />
            <SubmitButton
                testID="password-submit"
                label="Set password and sign in"
                isBusy={isBusy}
                onPress={submit}
            />
        </PreAuthCard>
    )
}
