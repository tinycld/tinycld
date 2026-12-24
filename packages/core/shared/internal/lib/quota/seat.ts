import { isRole, type Role } from '@tinycld/core/shared/lib/roles'

// Each role has its decision here, so a new role does not compile without one. A guest is free: the role gets no access
// to a package by itself.
const TAKES_SEAT: Readonly<Record<Role, boolean>> = {
    owner: true,
    admin: true,
    member: true,
    guest: false,
}

/** A role that the app does not know takes a seat: it must not be free because nobody thought of the seats. */
const roleTakesSeat = (role: string) => !isRole(role) || TAKES_SEAT[role]

/**
 * True when the account takes one of the seats that the operator limits. A disabled account is free: it cannot sign in. A
 * client row has no `role` and no `disabled` when the reader may not see them. With no role the answer is false: nothing
 * proves that the account takes a seat.
 */
export function usesSeat({
    role,
    disabled,
    deleted,
}: {
    role: string | undefined
    disabled: boolean | undefined
    deleted: boolean
}): boolean {
    return role !== undefined && roleTakesSeat(role) && !disabled && !deleted
}

/** The seats that are in use. `byRole` has the number of the accounts of each role, with no disabled or deleted one. */
export const seatsTaken = (byRole: Readonly<Record<string, number>>) =>
    Object.entries(byRole).reduce(
        (taken, [role, count]) => (roleTakesSeat(role) ? taken + count : taken),
        0
    )
