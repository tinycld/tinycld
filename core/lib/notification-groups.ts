import type { NotificationTypeDecl } from '@tinycld/core/lib/packages/types'

/** One heading of switches in Settings → Notifications. */
export interface NotificationGroup {
    label: string
    types: NotificationTypeDecl[]
}

interface PackageLike {
    name: string
    nav?: { label: string }
    notificationTypes?: NotificationTypeDecl[]
}

/**
 * The switch groups for Settings → Notifications: one group per installed
 * package that declares `notificationTypes` (headed by its nav label, else its
 * name), in package order, then the fixed groups after them. A package with no
 * declared types gets no group.
 */
export function notificationGroups(
    packages: readonly PackageLike[],
    fixed: readonly NotificationGroup[]
): NotificationGroup[] {
    const declared = packages
        .filter(p => (p.notificationTypes?.length ?? 0) > 0)
        .map(p => ({ label: p.nav?.label ?? p.name, types: p.notificationTypes ?? [] }))
    return [...declared, ...fixed]
}

/**
 * Whether a type is switched on. A type missing from the stored preferences
 * is on: the server sends a type unless the user turned it off.
 */
export function isNotificationTypeEnabled(prefs: Record<string, boolean>, type: string): boolean {
    return prefs[type] !== false
}
