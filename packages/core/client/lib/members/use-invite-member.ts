import { newId } from '@ferrobase/client'
import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import { useInviteStep } from '@tinycld/core/client/internal/lib/members/invite-steps'
import { linkOf, type MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import {
    INVITE_ROLES,
    type InviteRole,
    type InviteValues,
    inviteSchema,
    needsSeat,
} from '@tinycld/core/client/lib/members/invite-schema'
import { useNewRecordId } from '@tinycld/core/client/lib/new-record'
import { useCurrentRole } from '@tinycld/core/client/lib/use-current-role'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import type { RadioOption } from '@tinycld/core/client/ui/form'
import { ROLE_DESCRIPTIONS, ROLE_LABELS, rolesBelow } from '@tinycld/core/shared/lib/roles'

/** A person who has an account and no password yet. */
export interface InvitedPerson {
    id: string
    name: string
    email: string
}

export interface NewInvite {
    /** As the server has it: after a lost answer, the form can have another text. */
    person: InvitedPerson
    /** Null when the answer with the link got lost: `InviteLinkPanel` then offers a new one. */
    link: MemberLink | null
    /**
     * The first try made the invite, and the user changed the email or the role after it: the change was not used. The
     * role is the one that the person got.
     */
    droppedChange?: { role: string }
}

const REFUSALS = {
    conflict: {
        text: 'A person in the organization has this email already. If the invite is still open, open the person in Settings → Members to make a new link.',
        field: 'email',
    },
}

// The text of the server says that a guest uses no seat
const REFUSALS_WITH_NO_GUEST = {
    ...REFUSALS,
    seat_refused: {
        text: 'No seat is free. To free a seat, disable or remove a person in Settings → Members.',
    },
}

const NOT_MADE =
    'The server did not answer, and the invite was not made a moment ago. Choose Invite again: the app first looks if the invite is made now.'
const NOT_KNOWN =
    'The server did not answer, so it is not known if the invite is made. Choose Invite again: the app first looks if it is made.'

// An id starts with its time, in 10 characters
const beforeId = (id: string) => `${id.slice(0, 10)}${'0'.repeat(16)}`

/**
 * Asks the server for the invite with this id, after an answer that got lost. Null when the server does not have it. The
 * values are those of the form now, which can be newer than the invite.
 */
function useFindInvite() {
    const accountStep = useAccountStep()
    return async (id: string, values: InviteValues): Promise<NewInvite | null> => {
        try {
            // The ids are in order, so the page starts with the persons of that millisecond
            const { users } = await accountStep(auth => auth.admin.users({ after: beforeId(id) }))
            const found = users.find(user => user.id === id)
            if (!found) return null
            const { name, role } = found
            const email = found.email ?? ''
            const isSame =
                email.toLowerCase() === values.email.toLowerCase() && role === values.role
            const invite = { person: { id, name, email }, link: null }
            return isSame ? invite : { ...invite, droppedChange: { role } }
        } catch (error) {
            throw isAnswerLost(error) ? new SignInError('offline', { text: NOT_KNOWN }) : error
        }
    }
}

interface Offer {
    offered: readonly string[]
    isAtLimit: boolean
}

function optionsFor(role: string | null, { offered, isAtLimit }: Offer): RadioOption[] {
    const values = rolesBelow(role).filter(value => offered.includes(value))
    return values.map(value => {
        const isDisabled = isAtLimit && needsSeat(value)
        return {
            value,
            label: ROLE_LABELS[value],
            description: isDisabled ? 'No seat is free.' : ROLE_DESCRIPTIONS[value],
            isDisabled,
        }
    })
}

export interface InviteMemberOptions {
    isAtLimit: boolean
    onInvited: (invite: NewInvite) => void
    /** The roles that the form offers, of those below the role of the manager. Default: all of them. Keep `member` in it. */
    roles?: readonly InviteRole[]
    /** The form stays for the next person. An invite empties it, but not a field that the user changed meanwhile. */
    isForMany?: boolean
}

/**
 * The form that invites a person. `InviteForm` shows it. `onInvited` gets the link, which the server gives only one time:
 * give all of the invite to `InviteLinkPanel`, which also says when a change was not used. Use it only on a screen of an
 * owner or an admin.
 *
 * `isAtLimit` comes from `useSeatUsage` in a component above the form, which reads it before the form opens: the first
 * choice of the form depends on it.
 *
 *     const form = useInviteMember({ isAtLimit, onInvited: showInvite })
 *     <InviteForm form={form} />
 *     <Button onPress={form.send} isDisabled={form.isBusy}>…</Button>
 *
 *     // On the next screen, with the invite that `showInvite` got
 *     <InviteLinkPanel {...invite} />
 */
export function useInviteMember({
    isAtLimit,
    onInvited,
    roles: offered = INVITE_ROLES,
    isForMany = false,
}: InviteMemberOptions) {
    const { role } = useCurrentRole()
    const { available: canSend } = useWritesAvailable()
    const inviteStep = useInviteStep(offered.includes('guest') ? REFUSALS : REFUSALS_WITH_NO_GUEST)
    const findInvite = useFindInvite()
    // One id for each try: the server refuses a second invite with the same id, and sends no second mail
    const { isMaybeSaved, store } = useNewRecordId()
    const { control, error, isBusy, submit } = useAuthForm<InviteValues, NewInvite>({
        // The invite whose answer got lost can have the last seat, and the next try must find it
        schema: inviteSchema({ isAtLimit: isAtLimit && !isMaybeSaved, roles: offered }),
        defaultValues: {
            name: '',
            email: '',
            role: isAtLimit && offered.includes('guest') ? 'guest' : 'member',
        },
        operation: 'members.invite',
        isReusable: true,
        isEmptyAfterSave: isForMany,
        save: async values => {
            const { name, email, role: newRole } = values
            const { id, sent } = store.getState()
            const isRepeat = sent.length > 0
            // First, and not after a refusal: the own invite can also cause another one, such as "no seat is free"
            const stored = isRepeat ? await findInvite(id, values) : null
            if (stored) return stored
            const person = { id, email, ...(name === '' ? {} : { name }) }
            try {
                // Owed: no mail when the manager is the demo user, with `isDemoUser` of `server/demo` (G10)
                const { invite } = await inviteStep(auth =>
                    auth.admin.invite({ ...person, role: newRole, sendMail: true })
                )
                return { person: { id, name, email }, link: linkOf(invite, email) }
            } catch (cause) {
                const isLost = isAnswerLost(cause)
                if (isLost) store.setState({ id, sent: [...sent, values] })
                // The lost request can also come between the look and this one, and then cause any refusal
                const made = isLost || isRepeat ? await findInvite(id, values) : null
                if (made) return made
                throw isLost ? new SignInError('offline', { text: NOT_MADE }) : cause
            }
        },
        onSaved: made => {
            store.setState({ id: newId(), sent: [] })
            onInvited(made)
        },
    })
    return {
        control,
        /** A refusal that belongs to no field. */
        error,
        isBusy,
        roles: optionsFor(role, { offered, isAtLimit: isAtLimit && !isMaybeSaved }),
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend) submit()
        },
    }
}
