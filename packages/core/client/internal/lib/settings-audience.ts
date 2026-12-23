/**
 * Who a settings screen is for. The id of the screen gives it, because an entry of a manifest can name no role (G56).
 * The check of a screen hides it; the rules of the collections protect the data.
 */
export type SettingsAudience = 'account' | 'organization' | 'system'

/** `account-…` is for each user, `system-…` for the owner, and each other id for an owner or an admin. */
export function audienceOf(id: string): SettingsAudience {
    if (id.startsWith('account-')) return 'account'
    if (id.startsWith('system-')) return 'system'
    return 'organization'
}

/**
 * `role` is the one of `useCurrentRole`, null while it is not known. A screen of the account is open also then. A role
 * that core does not know opens only those.
 */
export function mayOpen(audience: SettingsAudience, role: string | null): boolean {
    if (audience === 'account') return true
    if (audience === 'system') return role === 'owner'
    return role === 'owner' || role === 'admin'
}
