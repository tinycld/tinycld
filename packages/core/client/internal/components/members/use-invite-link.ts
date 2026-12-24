import { useInviteStep } from '@tinycld/core/client/internal/lib/members/invite-steps'
import { linkOf, type MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useAccountLink } from '@tinycld/core/client/internal/lib/members/use-account-link'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useState } from 'react'

const REFUSALS = { conflict: { text: 'This person accepted the invite already.' } }

/**
 * The link of the invite of `userId`, and the actions on it. The server tells a link only one time. Another `linkEnds` takes
 * the link away.
 */
export function useInviteLink(userId: string, first: MemberLink | undefined, linkEnds: number) {
    const account = useAccountLink(linkEnds, first)
    const [isWithdrawn, setIsWithdrawn] = useState(false)
    const inviteStep = useInviteStep(REFUSALS)

    const showLink = (made: MemberLink) => {
        account.showLink(made)
        setIsWithdrawn(false)
    }
    const makeLink = useMutation({
        mutationKey: ['members', 'new-invite-link'],
        mutationFn: async () =>
            linkOf(await inviteStep(auth => auth.admin.inviteAgain(userId)), null),
        onSuccess: showLink,
    })
    const withdraw = useMutation({
        mutationKey: ['members', 'withdraw-invite'],
        mutationFn: () => inviteStep(auth => auth.admin.revokeInvite(userId)),
        onSuccess: () => {
            account.endLink()
            setIsWithdrawn(true)
        },
    })
    return {
        link: account.link,
        isWithdrawn,
        showLink,
        makeLink: () => {
            // The reset takes the link out of the cache of the mutations
            if (!makeLink.isPending) makeLink.mutate(undefined, { onSettled: makeLink.reset })
        },
        withdraw,
    }
}

/** Sends a new link to an address, which can be another one than the address of the account. */
export function useMailInviteLink(userId: string) {
    const inviteStep = useInviteStep(REFUSALS)
    return async (email: string) =>
        linkOf(
            // Owed: no mail when the manager is the demo user, with `isDemoUser` of `server/demo` (G10)
            await inviteStep(auth =>
                auth.admin.inviteAgain(userId, { sendMail: true, sendTo: email })
            ),
            email
        )
}
