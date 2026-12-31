import { outranks, ROLE_ORDER, type Role, rolesBelow } from '@tinycld/core/shared/lib/roles'

/** The user who acts. */
export interface ActingUser {
    id: string
    role: string | undefined
    isSuperuser: boolean
}

export interface TargetUser extends ActingUser {
    /** Null while the server did not tell it yet. */
    state: 'invited' | 'active' | 'disabled' | 'deleted' | 'package' | null
}

export interface MemberActions {
    /** The roles that `me` can give in place of the present one. */
    roles: Role[]
    canDisable: boolean
    canEnable: boolean
    canInviteAgain: boolean
    canResetPassword: boolean
    canResetMfa: boolean
    canSignOut: boolean
    canRemove: boolean
}

const NOTHING: MemberActions = {
    roles: [],
    canDisable: false,
    canEnable: false,
    canInviteAgain: false,
    canResetPassword: false,
    canResetMfa: false,
    canSignOut: false,
    canRemove: false,
}

/** `auth.managerRoles` in `package.json`. */
const isManager = (role: string | undefined) => role === 'owner' || role === 'admin'

/** False for a user who can act on no account. */
export const canManage = (me: ActingUser) => me.isSuperuser || isManager(me.role)

/**
 * True when `me` can act on the account of another person, also remove it. The server refuses one more removal: that of
 * the last owner.
 */
export const canActOn = (me: ActingUser, member: ActingUser) =>
    me.id !== member.id &&
    (me.isSuperuser ||
        (isManager(me.role) && !member.isSuperuser && outranks(me.role, member.role)))

/**
 * What `me` can do with the account of `member`. `ownerCount` is the number of owners who accepted the invite and are not
 * disabled.
 *
 * It only keeps a control that the server always refuses off the screen. The server is the guard, and `org-roles.test.ts`
 * compares its answers with this function. Some answers are "no" where the server says "yes": the sign-in help for a user
 * who cannot sign in, and a superuser who signs out or removes the own account here.
 *
 * An account of the state `package` has no password: an app signs its person in. A manager does the same with it as
 * with an active account. It has no invite to send again.
 */
export function memberActions(
    me: ActingUser,
    member: TargetUser,
    ownerCount: number
): MemberActions {
    if (!canActOn(me, member)) return NOTHING

    const { role, state } = member
    const isLastOwner = role === 'owner' && state === 'active' && ownerCount <= 1
    const given = me.isSuperuser ? ROLE_ORDER : rolesBelow(me.role)
    const isActive = state === 'active' || state === 'package'
    // A person who manages the server is never a guest
    const takes = (other: Role) => other !== role && !(member.isSuperuser && other === 'guest')
    return {
        roles: isLastOwner ? [] : given.filter(takes),
        canDisable: state !== 'disabled' && !isLastOwner,
        canEnable: state === 'disabled',
        canInviteAgain: state === 'invited',
        canResetPassword: isActive,
        canResetMfa: isActive,
        canSignOut: isActive,
        canRemove: !isLastOwner,
    }
}
