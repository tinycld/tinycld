/** What a user can do in a package, from the most to the least. */
export const ACCESS_LEVELS = ['full', 'readonly', 'none'] as const

export type AccessLevel = (typeof ACCESS_LEVELS)[number]

/** An owner and an admin have `full` in each package, and no row of `core/org_pkg_access` changes this. */
export const hasEachPackage = (role: string | undefined) => role === 'owner' || role === 'admin'

/** The level of a role with no row of `core/org_pkg_access`. */
export const defaultAccessOf = (role: string | undefined): AccessLevel =>
    hasEachPackage(role) || role === 'member' ? 'full' : 'none'
