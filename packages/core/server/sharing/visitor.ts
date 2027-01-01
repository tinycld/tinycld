import type { ShareVisitorKind } from '@tinycld/core/shared/lib/share-visitor'

export type { ShareVisitorKind }

// Not "all but a guest": a role that is not known has no place in the app
const MEMBERS = new Set(['owner', 'admin', 'member'])

/**
 * What a signed-in person is for the target of a link. `role` is the own right of the person on the target, without the
 * link: the package reads it. A person with no own right is a `visitor`, also a member: the app would show nothing of the
 * target.
 */
export function shareVisitorKind(
    user: { role: string; disabled?: boolean },
    role: string | null
): ShareVisitorKind {
    if (role === null || user.disabled) return 'visitor'
    if (user.role === 'guest') return 'guest'
    return MEMBERS.has(user.role) ? 'member' : 'visitor'
}
