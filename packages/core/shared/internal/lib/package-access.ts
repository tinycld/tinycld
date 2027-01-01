/** What a user can do in a package, from the most to the least. */
export const ACCESS_LEVELS = ['full', 'readonly', 'none'] as const

export type AccessLevel = (typeof ACCESS_LEVELS)[number]

/** An owner and an admin have `full` in each package, and no row of `core/org_pkg_access` changes this. */
export const hasEachPackage = (role: string | undefined) => role === 'owner' || role === 'admin'

/** The level of a role with no row of `core/org_pkg_access`. */
export const defaultAccessOf = (role: string | undefined): AccessLevel =>
    hasEachPackage(role) || role === 'member' ? 'full' : 'none'

/** The level of a role with `chosen`, the level of its row for the package. A role that is not known has `none`. */
export function accessOf(role: string | undefined, chosen?: AccessLevel): AccessLevel {
    if (hasEachPackage(role)) return 'full'
    if (role !== 'member' && role !== 'guest') return 'none'
    return chosen ?? defaultAccessOf(role)
}

/**
 * A level, or `shared`: a guest with no row for the package, who can use there what people shared with them. It is a
 * type of its own, and `accessOf` gives `none` for such a guest: so code that does not ask for the grant stays closed.
 */
export type PackageGrant = AccessLevel | 'shared'

export function grantOf(role: string | undefined, chosen?: AccessLevel): PackageGrant {
    if (role === 'guest' && chosen === undefined) return 'shared'
    return accessOf(role, chosen)
}
