import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import type { RemovalAnswer } from '@tinycld/core/client/internal/lib/members/handover'
import { useMemberStep } from '@tinycld/core/client/internal/lib/members/member-steps'
import { readStates } from '@tinycld/core/client/internal/lib/members/use-members'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { isCancelled, isSessionEnd, logDefect } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import type { Person } from '@tinycld/core/client/lib/use-persons'
import type { Reauth } from '@tinycld/core/client/lib/use-reauth'
import { useEffect } from 'react'

type WithProof = Reauth['withProof']

const PREVIEW = 'members.preview-removal'

// `offboard_refused`, `last_owner` and `transfer_target_invalid` have their texts in `lib/auth.ts`
const REFUSALS = {
    forbidden: { text: 'Your role does not permit this change.' },
    not_found: { text: 'This person is not in the organization now.' },
    last_superuser: {
        text: 'The server needs this account: it is the last one that manages the server.',
    },
    // The text of the server names a field and an index
    conflict: {
        text: 'The new owner already has a record that must be there only one time. Nothing changed. Choose another person.',
    },
    offboard_failed: {
        text: 'An app could not do its part of the removal, so nothing changed. Try again later.',
    },
    server_busy: { text: 'The server is busy, and nothing changed. Try again.' },
}

export interface Removal {
    userId: string
    /** The person, for a message. */
    name: string
    /** Who gets the work, or null: then the work stays, and only the published reports go to an owner or an admin. */
    heirId: string | null
}

/**
 * Removes a member. It resolves when the person is gone, with what the server did, or with null when its answer was lost.
 */
export function useRemoveMember(withProof: WithProof) {
    const step = useMemberStep(REFUSALS)
    const accountStep = useAccountStep()

    /** No text for the user can be true before the server says if the person is still there. */
    async function isGoneAfter(name: string, userId: string): Promise<boolean> {
        const states = await readStates(accountStep).catch(error => {
            if (isSessionEnd(error)) throw error
            const text = `The answer of the server did not arrive, so it is not known if ${name} is removed. Look at the list of members when the connection is back.`
            throw new SignInError('offline', { text })
        })
        return !states.has(userId)
    }

    return async ({ userId, name, heirId }: Removal): Promise<RemovalAnswer | null> => {
        const transferTo = heirId ?? undefined
        try {
            return await withProof(() => step(auth => auth.admin.remove(userId, { transferTo })))
        } catch (error) {
            if (!isAnswerLost(error)) throw error
            if (await isGoneAfter(name, userId)) return null
            // After a time-out the server can still be at work
            const text = `The answer of the server did not arrive. ${name} was still a member a moment ago. Look at the list before you try again.`
            throw new SignInError('offline', { text })
        }
    }
}

/**
 * What the removal with no new owner does, counted at each open of the dialog. The dialog shows only the report drafts
 * that are deleted. A count that failed shows nothing: the removal itself tells each refusal.
 */
export function useKeepPreview(userId: string, withProof: WithProof, isOpen: boolean) {
    const step = useMemberStep(REFUSALS)
    const { mutate, data } = useMutation({
        mutationKey: [PREVIEW],
        mutationFn: () =>
            withProof(() => step(auth => auth.admin.remove(userId, { dryRun: true }))),
        onError: error => {
            if (!isCancelled(error)) logDefect(PREVIEW, error)
        },
    })
    useEffect(() => {
        if (isOpen) mutate()
    }, [isOpen, mutate])
    return data
}

/** What goes to a new owner. The server does all the work of the removal, then takes it back. */
export function useRemovalPreview(userId: string, withProof: WithProof) {
    const step = useMemberStep(REFUSALS)
    return useMutation({
        mutationKey: [PREVIEW],
        // `isGuest` stays in the `variables`: a count for a member is not true for a guest
        mutationFn: ({ id }: Pick<Person, 'id' | 'isGuest'>) =>
            withProof(() =>
                step(auth => auth.admin.remove(userId, { transferTo: id, dryRun: true }))
            ),
        // The dialog shows it
        onError: error => {
            if (!isCancelled(error)) logDefect(PREVIEW, error)
        },
    })
}
