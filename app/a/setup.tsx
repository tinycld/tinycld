import { newId } from '@ferrobase/client'
import { DocumentTitle } from '@tinycld/core/client/components/DocumentTitle'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { NewPasswordFields } from '@tinycld/core/client/internal/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import {
    TokenLinkPage,
    type TokenLinkProps,
} from '@tinycld/core/client/internal/components/connect/TokenLinkPage'
import { WithSession } from '@tinycld/core/client/internal/components/WithSession'
import { StartingScreen } from '@tinycld/core/client/internal/components/workspace/sign-in/StartScreens'
import { finishLink, isLastLink } from '@tinycld/core/client/internal/lib/link-token'
import {
    useNeedsSetup,
    useSetupDone,
} from '@tinycld/core/client/internal/lib/setup/use-needs-setup'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/client/internal/lib/use-server-address'
import { SignInError, signInStep } from '@tinycld/core/client/lib/auth'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { type Control, TextInput, type z } from '@tinycld/core/client/ui/form'
import { firstOwnerSchema } from '@tinycld/core/shared/internal/lib/sign-in-schemas'
import { Redirect } from 'one'
import { useState } from 'react'

export { AppErrorBoundary as ErrorBoundary } from '@tinycld/core/client/components/AppErrorBoundary'

type FirstOwner = z.infer<typeof firstOwnerSchema>

/** The first start of a server: nobody can sign in until the owner that this page makes is there. */
export default function Setup() {
    return (
        <WithSession>
            <DocumentTitle title="Set up" includeOrg={false} />
            <TokenLinkPage page="/a/setup" Content={SetupBody} />
        </WithSession>
    )
}

function SetupBody({ token, linkNumber }: TokenLinkProps) {
    const needsSetup = useNeedsSetup()
    if (needsSetup === undefined) return <StartingScreen />
    if (!needsSetup) return <Redirect href="/" />
    return <FirstOwnerForm linkToken={token} linkNumber={linkNumber} />
}

interface FirstOwnerLink {
    linkToken: string | null
    linkNumber: number
}

async function createFirstOwner({ token, name, email, password }: FirstOwner): Promise<void> {
    try {
        await signInStep(auth => auth.setup({ token, id: newId(), email, name, password }))
    } catch (error) {
        if (!(error instanceof SignInError) || error.code !== 'invalid_token') throw error
        const text = 'This setup token is not correct. The log of the server has it.'
        throw new SignInError(error.code, { text, field: 'token' })
    }
}

interface SaveOptions {
    linkNumber: number
    askForToken: () => void
}

async function saveFirstOwner(
    values: FirstOwner,
    { linkNumber, askForToken }: SaveOptions
): Promise<void> {
    try {
        await createFirstOwner(values)
    } catch (error) {
        const code = error instanceof SignInError ? error.code : null
        // Another person made the owner while this form was open: the server has no setup any more
        if (code === 'not_found') {
            const { setNotice } = useSignInNoticeStore.getState()
            // A second link can be for another server, and the notice would then show there
            if (isLastLink(linkNumber)) setNotice('This server has an owner already. Sign in.')
            return
        }
        if (code === 'invalid_token') askForToken()
        throw error
    }
}

function useFirstOwnerForm({ linkToken, linkNumber }: FirstOwnerLink) {
    // The token of the link is not on the screen, but the user must be able to change a refused one
    const [asksForToken, setAsksForToken] = useState(linkToken === null)
    const setupDone = useSetupDone()
    const form = useAuthForm({
        schema: firstOwnerSchema,
        defaultValues: {
            token: linkToken ?? '',
            name: '',
            email: '',
            password: '',
            confirmPassword: '',
        },
        operation: 'set up the server',
        save: values =>
            saveFirstOwner(values, { linkNumber, askForToken: () => setAsksForToken(true) }),
        onSaved: () => {
            setupDone()
            if (finishLink(linkNumber)) openPage('/', { action: 'replace' })
        },
    })
    return { ...form, asksForToken }
}

function FirstOwnerForm(link: FirstOwnerLink) {
    const { control, submit, isBusy, error, asksForToken } = useFirstOwnerForm(link)
    const host = useServerHost()
    return (
        <PreAuthCard
            testID="first-owner"
            title="Set up your server"
            description={`Create the owner of ${host}. The owner invites the other people.`}
        >
            <FormMessage testID="setup-error" text={error} />
            <TokenField isVisible={asksForToken} control={control} isBusy={isBusy} />
            <TextInput
                control={control}
                name="name"
                label="Name"
                placeholder="Your name"
                autoComplete="name"
                textContentType="name"
                editable={!isBusy}
            />
            <TextInput
                control={control}
                name="email"
                label="Email"
                placeholder="alice@company.com"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
                keyboardType="email-address"
                editable={!isBusy}
            />
            <NewPasswordFields control={control} isBusy={isBusy} onSubmit={submit} />
            <SubmitButton
                testID="setup-submit"
                label="Create the owner"
                isBusy={isBusy}
                onPress={submit}
            />
        </PreAuthCard>
    )
}

interface TokenFieldProps {
    isVisible: boolean
    control: Control<FirstOwner>
    isBusy: boolean
}

function TokenField({ isVisible, control, isBusy }: TokenFieldProps) {
    if (!isVisible) return null
    return (
        <TextInput
            control={control}
            name="token"
            testID="setup-token"
            label="Setup token"
            hint="The server writes it in its log when it starts with no owner."
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isBusy}
        />
    )
}
