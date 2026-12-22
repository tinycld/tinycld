import { newId } from '@ferrobase/client'
import { FormMessage } from '@tinycld/core/components/connect/FormMessage'
import { NewPasswordFields } from '@tinycld/core/components/connect/NewPasswordFields'
import { PreAuthCard } from '@tinycld/core/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/components/connect/SubmitButton'
import { TokenLinkPage, type TokenLinkProps } from '@tinycld/core/components/connect/TokenLinkPage'
import { DocumentTitle } from '@tinycld/core/components/DocumentTitle'
import { StartingScreen } from '@tinycld/core/components/workspace/sign-in/StartScreens'
import { SignInError, signInStep } from '@tinycld/core/lib/auth'
import { forgetLinkToken } from '@tinycld/core/lib/link-token'
import { useNeedsSetup, useSetupDone } from '@tinycld/core/lib/setup/use-needs-setup'
import { firstOwnerSchema } from '@tinycld/core/lib/sign-in-schemas'
import { useSignInNoticeStore } from '@tinycld/core/lib/stores/sign-in-notice-store'
import { useAuthForm } from '@tinycld/core/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/lib/use-server-address'
import { type Control, TextInput, type z } from '@tinycld/core/ui/form'
import { Redirect, router } from 'one'
import { useState } from 'react'

type FirstOwner = z.infer<typeof firstOwnerSchema>

/** The first start of a server: nobody can sign in until the owner that this page makes is there. */
export default function Setup() {
    return (
        <>
            <DocumentTitle title="Set up" includeOrg={false} />
            <TokenLinkPage page="/a/setup" Content={SetupBody} />
        </>
    )
}

function SetupBody({ token }: TokenLinkProps) {
    const needsSetup = useNeedsSetup()
    if (needsSetup === undefined) return <StartingScreen />
    if (!needsSetup) return <Redirect href="/" />
    return <FirstOwnerForm linkToken={token} />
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

async function saveFirstOwner(values: FirstOwner, askForToken: () => void): Promise<void> {
    try {
        await createFirstOwner(values)
    } catch (error) {
        const code = error instanceof SignInError ? error.code : null
        // Another person made the owner while this form was open: the server has no setup any more
        if (code === 'not_found') {
            useSignInNoticeStore.getState().setNotice('This server has an owner already. Sign in.')
            return
        }
        if (code === 'invalid_token') askForToken()
        throw error
    }
}

function useFirstOwnerForm(linkToken: string | null) {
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
        save: values => saveFirstOwner(values, () => setAsksForToken(true)),
        onSaved: () => {
            forgetLinkToken()
            setupDone()
            router.replace('/')
        },
    })
    return { ...form, asksForToken }
}

function FirstOwnerForm({ linkToken }: { linkToken: string | null }) {
    const { control, submit, isBusy, error, asksForToken } = useFirstOwnerForm(linkToken)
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
