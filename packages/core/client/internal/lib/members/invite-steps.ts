import type { Auth } from '@ferrobase/client/auth'
import { useRefreshMemberStates } from '@tinycld/core/client/internal/lib/members/use-members'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'

/** The link of an invite. It is a secret: keep it only in the state of a component. */
export interface InviteLink {
    url: string
    /** Milliseconds. */
    expiresAt: number
    /** The address that the server got for the mail, or null. The answer does not tell if the mail went out. */
    mailedTo: string | null
}

type IssuedInvite = Awaited<ReturnType<Auth['admin']['inviteAgain']>>

/** `ferrobase.auth.app` in `package.json` gives each server a link. */
export function linkOf({ link, expiresAt }: IssuedInvite, mailedTo: string | null): InviteLink {
    if (link === null) throw new Error('the server gave no link for the invite')
    return { url: link, expiresAt, mailedTo }
}

type Refusals = Readonly<Record<string, { text: string; field?: string }>>

const REFUSALS: Refusals = {
    // The code does not tell which limit it was: 30 in 15 minutes from one client, or three in an hour to one address
    rate_limited: {
        text: 'Too many invites in a short time. Try again in 15 minutes. For the same person, it can take an hour.',
    },
    forbidden: { text: 'Your role does not permit an invite for this person.' },
    not_found: { text: 'This person is not in the organization now.' },
}

/** `useAccountStep` for a call about an invite: a refusal has a text about the invite, and the states are read again. */
export function useInviteStep(refusals: Refusals) {
    const accountStep = useAccountStep()
    const refreshStates = useRefreshMemberStates()
    return async <T>(work: (auth: Auth) => Promise<T>): Promise<T> => {
        try {
            return await accountStep(work)
        } catch (error) {
            const code = error instanceof SignInError ? error.code : ''
            const refusal = { ...REFUSALS, ...refusals }[code]
            throw refusal ? new SignInError(code, refusal) : error
        } finally {
            refreshStates()
        }
    }
}
