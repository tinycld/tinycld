import { outranks, ROLE_ORDER, type Role, rolesBelow } from '@tinycld/core/shared/lib/roles'

/** The user who acts. */
export interface ActingUser {
    id: string
    role: string | undefined
    isSuperuser: boolean
}

export interface TargetUser extends ActingUser {
    /** Null while the server did not tell it yet. */
    state: 'invited' | 'active' | 'disabled' | 'deleted' | null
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

/**
 * What `me` can do with the account of `member`. `ownerCount` is the number of owners who accepted the invite and are not
 * disabled.
 *
 * It only keeps a control that the server always refuses off the screen. The server is the guard, and `org-roles.test.ts`
 * compares its answers with this function. Two answers are "no" where the server says "yes": the sign-in help for a user
 * who cannot sign in, and a superuser who signs out or removes the own account here.
 */
export function memberActions(
    me: ActingUser,
    member: TargetUser,
    ownerCount: number
): MemberActions {
    if (me.id === member.id) return NOTHING
    const isBelow = isManager(me.role) && !member.isSuperuser && outranks(me.role, member.role)
    if (!me.isSuperuser && !isBelow) return NOTHING

    const { role, state } = member
    const isLastOwner = role === 'owner' && state === 'active' && ownerCount <= 1
    const given = me.isSuperuser ? ROLE_ORDER : rolesBelow(me.role)
    const isActive = state === 'active'
    return {
        roles: isLastOwner ? [] : given.filter(other => other !== role),
        canDisable: state !== 'disabled' && !isLastOwner,
        canEnable: state === 'disabled',
        canInviteAgain: state === 'invited',
        canResetPassword: isActive,
        canResetMfa: isActive,
        canSignOut: isActive,
        canRemove: !isLastOwner,
    }
}
