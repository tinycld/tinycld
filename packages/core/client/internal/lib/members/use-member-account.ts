import { linkOf, useMemberStep } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useRefreshMemberStates } from '@tinycld/core/client/internal/lib/members/use-members'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { Reauth } from '@tinycld/core/client/lib/use-reauth'
import type { Role } from '@tinycld/core/shared/lib/roles'

type WithProof = Reauth['withProof']

const REFUSALS = {
    forbidden: { text: 'Your role does not permit this change.' },
    not_found: { text: 'This person is not in the organization now.' },
    last_owner: {
        text: 'This is the last owner. Make another person an owner first.',
    },
    last_superuser: {
        text: 'The server needs this account: it is the last one that manages the server.',
    },
}

/** The role, and who can sign in. The live row of the member shows the result, and a failure shows a message. */
export function useMemberAccount(userId: string) {
    const step = useMemberStep(REFUSALS)
    const changeRole = useMutation({
        mutationKey: ['members', 'change-role'],
        mutationFn: async (role: Role) => {
            await step(auth => auth.admin.update(userId, { role }))
        },
    })
    const setDisabled = useMutation({
        mutationKey: ['members', 'set-disabled'],
        mutationFn: async (disabled: boolean) => {
            await step(auth => auth.admin.update(userId, { disabled }))
        },
    })
    const signOut = useMutation({
        mutationKey: ['members', 'sign-out'],
        mutationFn: () => step(auth => auth.admin.signOut(userId)),
    })
    return { changeRole, setDisabled, signOut }
}

const RESET_REFUSALS = {
    ...REFUSALS,
    // The code does not tell which limit it was: 30 in 15 minutes from one client, or three in an hour to one address
    rate_limited: {
        text: 'Too many links in a short time. Try again in 15 minutes. For the same person, it can take an hour.',
    },
    conflict: { text: 'This person did not accept the invite yet. Send a new invite link.' },
}

/** Gives a link for a new password. With `mailTo`, the server also sends it to that address. An older link stops. */
export function useResetLink(userId: string, withProof: WithProof) {
    const step = useMemberStep(RESET_REFUSALS)
    return async (mailTo: string | null) => {
        const options = mailTo === null ? {} : { sendMail: true, sendTo: mailTo }
        // Owed: no mail when the manager is the demo user, with `isDemoUser` of `server/demo` (G10)
        const reset = await withProof(() =>
            step(auth => auth.admin.passwordResetLink(userId, options))
        )
        return linkOf(reset, mailTo)
    }
}

/** `onReset` runs when the server made the reset, also when the component of the hook is gone by then. */
export function useResetMfa(userId: string, withProof: WithProof, onReset: () => void) {
    const step = useMemberStep(REFUSALS)
    const refreshStates = useRefreshMemberStates()
    return useMutation({
        mutationKey: ['members', 'reset-mfa'],
        mutationFn: async () => {
            await withProof(() => step(auth => auth.admin.resetMfa(userId)))
            // Before the wait below, in which the user can make a new link
            onReset()
            // The second factor is not live. The dialog stays until the new state is here, which the screen can show later.
            await refreshStates()
        },
    })
}
