// A guest is free: the role gets no access to a package by itself. A disabled account is free: it cannot sign in.
const SEAT_ROLES: ReadonlySet<string> = new Set(['owner', 'admin', 'member'])

/**
 * True when the account takes one of the seats that the operator limits. A client row has no `role` and no `disabled`
 * when the reader may not see them. With no role the answer is false: nothing proves that the account takes a seat.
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
    return role !== undefined && SEAT_ROLES.has(role) && !disabled && !deleted
}
