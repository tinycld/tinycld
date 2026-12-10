import type { NotificationTypeDecl } from '@tinycld/core/lib/packages/types'

/** One heading of switches in Settings → Notifications. */
export interface NotificationGroup {
    label: string
    types: NotificationTypeDecl[]
}

/**
 * Core's own notification types. A package's types come from its manifest
 * (`notificationTypes`, see notificationGroups); core lists none of them.
 *
 * Not here on purpose: core.backup.failed, core.restore.failed and
 * core.backup.unrestored. They warn administrators that data may be lost, so
 * they get no switch.
 */
export const CORE_NOTIFICATION_GROUPS: NotificationGroup[] = [
    {
        label: 'General',
        types: [
            { type: 'org_invite', label: 'Organization invites' },
            { type: 'comment_mention', label: 'Mentions in document comments' },
            { type: 'automation', label: 'Notifications from your rules' },
            { type: 'automation_disabled', label: 'Rules turned off after repeated failures' },
            { type: 'core.backup.succeeded', label: 'Backups completed (administrators)' },
            { type: 'core.restore.succeeded', label: 'Restores completed (administrators)' },
            {
                type: 'core.web_form.delivery_failed',
                label: 'Web form delivery failures (administrators)',
            },
        ],
    },
]

/**
 * Whether a type belongs to core: one of its switches, or any `core.` type
 * (which covers the types that get no switch). A package must not declare
 * one: its switch would also mute core's notification of that type.
 */
export function isCoreNotificationType(type: string): boolean {
    if (type.startsWith('core.')) return true
    return CORE_NOTIFICATION_GROUPS.some(group => group.types.some(t => t.type === type))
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
