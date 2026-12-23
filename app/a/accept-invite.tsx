import type { InviteView } from '@ferrobase/client/auth'
import { useQuery } from '@tanstack/react-query'
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { InvalidLinkCard } from '@tinycld/core/client/internal/components/connect/InvalidLinkCard'
import { LoadErrorCard } from '@tinycld/core/client/internal/components/connect/LoadErrorCard'
import { NewPasswordFields } from '@tinycld/core/client/internal/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import {
    TokenLinkPage,
    type TokenLinkProps,
} from '@tinycld/core/client/internal/components/connect/TokenLinkPage'
import { StartingScreen } from '@tinycld/core/client/internal/components/workspace/sign-in/StartScreens'
import { finishLink } from '@tinycld/core/client/internal/lib/link-token'
import { shownName, singleLine } from '@tinycld/core/client/internal/lib/server-text'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/client/internal/lib/use-server-address'
import { SignInError, signInStep, useAuth } from '@tinycld/core/client/lib/auth'
import { TextInput } from '@tinycld/core/client/ui/form'
import { acceptInviteSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { router } from 'one'
import { Text, View } from 'react-native'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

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
    if (link.token !== null && invite) {
        return <AcceptForm token={link.token} linkNumber={link.linkNumber} invite={invite} />
    }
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

/** The server writes this name, so it has a label and one line, below the name of the server. */
function InvitedAccount({ name }: { name: string }) {
    if (name === '') return null
    return (
        <View className="mb-4">
            <Text className="text-xs text-muted-foreground">Account</Text>
            <Text testID="invite-account" numberOfLines={1} className="text-sm text-foreground">
                {name}
            </Text>
        </View>
    )
}

/** The new user takes the place of the one who is signed in. Null when nobody is, and from the moment of the change. */
function useReplacedUser(isBusy: boolean): string | null {
    const { user } = useAuth({ throwIfAnon: false })
    if (user === null || isBusy) return null
    return `You are signed in as ${shownName(user)}. This signs you out.`
}

interface AcceptFormProps {
    token: string
    linkNumber: number
    invite: InviteView
}

function AcceptForm({ token, linkNumber, invite }: AcceptFormProps) {
    const host = useServerHost()
    const { control, submit, isBusy, error } = useAuthForm({
        schema: acceptInviteSchema,
        defaultValues: { name: singleLine(invite.name), password: '', confirmPassword: '' },
        operation: 'accept an invite',
        save: ({ name, password }) => signInStep(auth => auth.acceptInvite(token, name, password)),
        // The gate shows the app, or the setup of the second factor that the organization requires
        onSaved: () => {
            if (finishLink(linkNumber)) router.replace('/')
        },
    })
    const replacedUser = useReplacedUser(isBusy)
    return (
        <PreAuthCard
            title="You're invited"
            host={host}
            description="Choose a password to finish setting up your account."
        >
            <InvitedAccount name={singleLine(invite.email ?? invite.username ?? '')} />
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
