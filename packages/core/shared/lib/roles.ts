/** The roles of the organization, from the one that can do the most to the one that can do the least. */
export const ROLE_ORDER = ['owner', 'admin', 'member', 'guest'] as const

export type Role = (typeof ROLE_ORDER)[number]

export const ROLE_LABELS: Readonly<Record<Role, string>> = {
    owner: 'Owner',
    admin: 'Admin',
    member: 'Member',
    guest: 'Guest',
}

export const ROLE_DESCRIPTIONS: Readonly<Record<Role, string>> = {
    owner: 'Full control: the members, each setting and each role.',
    admin: 'Manages the members, the settings and the data of the organization.',
    member: 'Uses the installed apps each day.',
    guest: 'Sees only what you share with this person.',
}

export const isRole = (role: string | null | undefined): role is Role =>
    ROLE_ORDER.some(known => known === role)

/** The roles that a manager with this role can give, and whose users that manager can change. */
export const rolesBelow = (role: string | null | undefined): Role[] =>
    isRole(role) ? ROLE_ORDER.slice(ROLE_ORDER.indexOf(role) + 1) : []

/**
 * True when a manager with the role `own` can change a user with the role `other`. The server also looks at superusers,
 * which the app does not know: a superuser can change each user, and no other manager can change a superuser.
 */
export const outranks = (own: string | null | undefined, other: string | null | undefined) =>
    rolesBelow(own).some(role => role === other)
