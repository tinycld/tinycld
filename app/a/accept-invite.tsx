import type { InviteView } from '@ferrobase/client/auth'
import { useQuery } from '@tanstack/react-query'
import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { InvalidLinkCard } from '@tinycld/core/components/connect/InvalidLinkCard'
import { LoadErrorCard } from '@tinycld/core/components/connect/LoadErrorCard'
import { NewPasswordFields } from '@tinycld/core/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/components/connect/SubmitButton'
import { TokenLinkPage, type TokenLinkProps } from '@tinycld/core/components/connect/TokenLinkPage'
import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import { StartingScreen } from '@tinycld/core/components/workspace/sign-in/StartScreens'
import { SignInError, signInStep, useAuth } from '@tinycld/core/lib/auth'
import { forgetLinkToken } from '@tinycld/core/lib/link-token'
import { acceptInviteSchema } from '@tinycld/core/lib/sign-in-schemas'
import { useAuthForm } from '@tinycld/core/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/lib/use-server-address'
import { TextInput } from '@tinycld/core/ui/form'
import { router } from 'one'

/** The invite of `token`. Null when the server does not know the token, or not any more. */
async function inspectInvite(token: string): Promise<InviteView | null> {
    try {
        return await signInStep(auth => auth.inspectInvite(token))
    } catch (error) {
        if (error instanceof SignInError && error.code === 'invalid_token') return null
        throw error
    }
}

function useInvite({ token, linkNumber }: TokenLinkProps) {
    return useQuery({
        queryKey: ['invite', linkNumber],
        queryFn: () => (token === null ? null : inspectInvite(token)),
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
        retry: false,
    })
}

export default function AcceptInvite() {
    return (
        <>
            <DocumentTitle title="Accept invite" includeOrg={false} />
            <TokenLinkPage page="/a/accept-invite" Content={AcceptInviteBody} />
        </>
    )
}

function AcceptInviteBody(link: TokenLinkProps) {
    const { data: invite, error, isPending, refetch } = useInvite(link)
    if (isPending) return <StartingScreen />
    if (link.token !== null && invite) return <AcceptForm token={link.token} invite={invite} />
    if (error !== null) {
        return (
            <LoadErrorCard
                title="The invitation did not load"
                message={error.message}
                onRetry={() => void refetch()}
            />
        )
    }
    return <InvalidLinkCard help="Ask the person who invited you for a new link." />
}

/** The new user takes the place of the one who is signed in. Null when nobody is, and from the moment of the change. */
function useReplacedUser(isBusy: boolean): string | null {
    const { user } = useAuth({ throwIfAnon: false })
    if (user === null || isBusy) return null
    return `You are signed in as ${user.name || user.email}. This signs you out.`
}

function AcceptForm({ token, invite }: { token: string; invite: InviteView }) {
    const host = useServerHost()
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
    const replacedUser = useReplacedUser(isBusy)
    const account = invite.email ?? invite.username ?? 'your account'
    return (
        <PreAuthCard
            title="You're invited"
            description={`Choose a password for ${account} on ${host} to finish setting up your account.`}
        >
            <FormMessage testID="invite-signs-out" tone="info" text={replacedUser} />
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
