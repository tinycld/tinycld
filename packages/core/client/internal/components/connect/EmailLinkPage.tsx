import type { Auth } from '@ferrobase/client/auth'
import { ContinueButton } from '@tinycld/core/client/internal/components/connect/ContinueButton'
import { FormMessage } from '@tinycld/core/client/internal/components/connect/FormMessage'
import { InvalidLinkCard } from '@tinycld/core/client/internal/components/connect/InvalidLinkCard'
import { PreAuthCard } from '@tinycld/core/client/internal/components/connect/PreAuthCard'
import { SubmitButton } from '@tinycld/core/client/internal/components/connect/SubmitButton'
import {
    TokenLinkPage,
    type TokenLinkProps,
} from '@tinycld/core/client/internal/components/connect/TokenLinkPage'
import { finishLink } from '@tinycld/core/client/internal/lib/link-token'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useServerHost } from '@tinycld/core/client/internal/lib/use-server-address'
import { useSignedInNote } from '@tinycld/core/client/internal/lib/use-signed-in-note'
import { SignInError, signInStep } from '@tinycld/core/client/lib/auth'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { useState } from 'react'
import { View } from 'react-native'

interface EmailLink {
    title: string
    description: string
    action: string
    /** The title and the text after the server took the link. */
    done: { title: string; description: string }
    /** What the user can do when the link is old. */
    help: string
    confirm: (auth: Auth, token: string) => Promise<void>
}

const LINKS = {
    '/a/verify-email': {
        title: 'Confirm your email',
        description: 'Confirm that the address that got this mail is yours.',
        action: 'Confirm this email',
        done: {
            title: 'Your email is confirmed',
            description: 'The server now knows that the address is yours.',
        },
        help: 'If you used it before, your email is confirmed. If not, open Settings, then Profile, and select "Send a verification mail".',
        confirm: (auth, token) => auth.confirmEmailVerification(token),
    },
    '/a/confirm-email': {
        title: 'Change your email',
        description: 'The address that got this mail then takes the place of your old one.',
        action: 'Use the new email',
        done: {
            title: 'Your email is changed',
            description: 'From now on, sign in with the new address.',
        },
        help: 'If you used it before, your email is changed. If not, open Settings, then Profile, and select "Change email".',
        confirm: (auth, token) => auth.confirmEmailChange(token),
    },
} satisfies Record<string, EmailLink>

type EmailLinkPath = keyof typeof LINKS

const CONTENT = {
    '/a/verify-email': (props: TokenLinkProps) => (
        <EmailLinkBody link={LINKS['/a/verify-email']} {...props} />
    ),
    '/a/confirm-email': (props: TokenLinkProps) => (
        <EmailLinkBody link={LINKS['/a/confirm-email']} {...props} />
    ),
}

/**
 * The page of a mail link that is about an email. It sends nothing before the user presses the button: a mail program can
 * open each link of a mail by itself.
 */
export function EmailLinkPage({ page }: { page: EmailLinkPath }) {
    return <TokenLinkPage page={page} Content={CONTENT[page]} />
}

interface EmailLinkBodyProps extends TokenLinkProps {
    link: EmailLink
}

function EmailLinkBody({ link, token, linkNumber }: EmailLinkBodyProps) {
    const [answer, setAnswer] = useState<LinkAnswer | null>(null)
    if (token === null || answer === 'refused') return <InvalidLinkCard help={link.help} />
    if (answer === 'taken') return <DoneCard {...link.done} />
    const finish = (result: LinkAnswer) => {
        if (finishLink(linkNumber)) setAnswer(result)
    }
    return <ConfirmCard link={link} token={token} onAnswer={finish} />
}

type LinkAnswer = 'taken' | 'refused'

/** An old link is an answer and no failure: the user needs another page then, and not a message on this one. */
async function sendToken(link: EmailLink, token: string): Promise<LinkAnswer> {
    try {
        await signInStep(auth => link.confirm(auth, token))
        return 'taken'
    } catch (error) {
        if (error instanceof SignInError && error.code === 'invalid_token') return 'refused'
        throw error
    }
}

interface ConfirmCardProps {
    link: EmailLink
    token: string
    onAnswer: (answer: LinkAnswer) => void
}

const noFields = z.object({})

function ConfirmCard({ link, token, onAnswer }: ConfirmCardProps) {
    const host = useServerHost()
    const signedInNote = useSignedInNote()
    const { submit, isBusy, error } = useAuthForm({
        schema: noFields,
        defaultValues: {},
        operation: 'use a link about an email',
        save: () => sendToken(link, token),
        onSaved: onAnswer,
    })
    return (
        <PreAuthCard title={link.title} host={host} description={link.description}>
            <FormMessage testID="link-signed-in" tone="info" text={signedInNote} />
            <FormMessage testID="email-link-error" text={error} />
            <SubmitButton
                testID="email-link-submit"
                label={link.action}
                isBusy={isBusy}
                onPress={submit}
            />
        </PreAuthCard>
    )
}

function DoneCard({ title, description }: EmailLink['done']) {
    const host = useServerHost()
    return (
        <PreAuthCard testID="email-link-done" title={title} host={host} description={description}>
            <View className="mt-2">
                <ContinueButton />
            </View>
        </PreAuthCard>
    )
}
