import { newId } from '@ferrobase/client'
import { useInviteStep } from '@tinycld/core/client/internal/lib/members/invite-steps'
import { linkOf, type MemberLink } from '@tinycld/core/client/internal/lib/members/member-steps'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import {
    INVITE_ROLES,
    type InviteRole,
    type InviteValues,
    inviteSchema,
    needsSeat,
} from '@tinycld/core/client/lib/members/invite-schema'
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
    person: InvitedPerson
    link: MemberLink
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
 * show it in `InviteLinkPanel`. Use it only on a screen of an owner or an admin.
 *
 * `isAtLimit` comes from `useSeatUsage` in a component above the form, which reads it before the form opens: the first
 * choice of the form depends on it.
 *
 *     const form = useInviteMember({
 *         isAtLimit,
 *         onInvited: ({ person, link }) => showLink(person, link),
 *     })
 *     <InviteForm form={form} />
 *     <Button onPress={form.send} isDisabled={form.isBusy}>…</Button>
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
    const { control, error, isBusy, submit } = useAuthForm<InviteValues, NewInvite>({
        schema: inviteSchema({ isAtLimit, roles: offered }),
        defaultValues: {
            name: '',
            email: '',
            role: isAtLimit && offered.includes('guest') ? 'guest' : 'member',
        },
        operation: 'members.invite',
        isReusable: true,
        isEmptyAfterSave: isForMany,
        save: async ({ name, email, role: newRole }) => {
            const id = newId()
            const person = { id, email, ...(name === '' ? {} : { name }) }
            // Owed: no mail when the manager is the demo user, with `isDemoUser` of `server/demo` (G10)
            const { invite } = await inviteStep(auth =>
                auth.admin.invite({ ...person, role: newRole, sendMail: true })
            )
            return { person: { id, name, email }, link: linkOf(invite, email) }
        },
        onSaved: onInvited,
    })
    return {
        control,
        /** A refusal that belongs to no field. */
        error,
        isBusy,
        roles: optionsFor(role, { offered, isAtLimit }),
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend) submit()
        },
    }
}
