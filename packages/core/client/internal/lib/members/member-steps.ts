import type { Auth } from '@ferrobase/client/auth'
import { useRefreshMemberStates } from '@tinycld/core/client/internal/lib/members/use-members'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'

/** A link that gives an account to the person who opens it. It is a secret: keep it only in the state of a component. */
export interface MemberLink {
    url: string
    /** Milliseconds. */
    expiresAt: number
    /** The address that the server got for the mail, or null. The answer does not tell if the mail went out. */
    mailedTo: string | null
}

/** `ferrobase.auth.app` in `package.json` gives each server its links. */
export function linkOf(
    { link, expiresAt }: { link: string | null; expiresAt: number },
    mailedTo: string | null
): MemberLink {
    if (link === null) throw new Error('the server gave no link')
    return { url: link, expiresAt, mailedTo }
}

export type StepRefusals = Readonly<Record<string, { text: string; field?: string }>>

// An invite, an enable and a new role can get it. The text of the server for `seat_refused` tells what to do, so it shows
// as it is, unless the caller gives its own text.
const SEAT_CHECK_FAILED: StepRefusals = {
    seat_check_failed: {
        text: 'The server could not check if a seat is free. Nothing changed. Try again.',
    },
}

/** `useAccountStep` for a call about a member: `refusals` has the texts, and the states are read again. */
export function useMemberStep(ownRefusals: StepRefusals) {
    const refusals = { ...SEAT_CHECK_FAILED, ...ownRefusals }
    const accountStep = useAccountStep()
    const refreshStates = useRefreshMemberStates()
    return async <T>(work: (auth: Auth) => Promise<T>): Promise<T> => {
        try {
            return await accountStep(work)
        } catch (error) {
            const code = error instanceof SignInError ? error.code : ''
            const refusal = refusals[code]
            throw refusal ? new SignInError(code, refusal) : error
        } finally {
            void refreshStates()
        }
    }
}
