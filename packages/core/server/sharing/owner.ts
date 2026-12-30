// Who can hold a share link. A guest and a disabled person can neither see nor close a link, so it must not stay open to
// its visitors. This is a read at each check of a link, and not a hook on `users`: the sign-in system writes a role or a
// disable with no `before` and no `beforeCommit` hook, and an `after` hook can run some minutes late.

import type { log } from 'ferrobase:server'

// Not "all but a guest": a role that is not known holds nothing
const HOLDERS = new Set(['owner', 'admin', 'member'])

interface ShareOwnerServer {
    /** With full authority: `ctx.admin.db`. A visitor has no user, and gets nothing of the row. */
    db: {
        get(
            collection: 'users',
            id: string,
            options: { readonly fields: readonly ['role', 'disabled', 'deleted'] }
        ): Promise<{
            readonly role?: string
            readonly disabled?: boolean
            readonly deleted?: boolean
        } | null>
    }
    /** `log` of `ferrobase:server`. */
    log: Pick<typeof log, 'warn'>
}

/**
 * Whether the owner of a link can hold it now: an owner, an admin or a member who is not disabled and not deleted. Each
 * other case is false, and so is a link with no owner. A read that fails throws its error: the visitor then gets a server
 * error, which the page shows with "Try again", and not the answer that the link is gone. `context` is the area of the
 * log, such as `widgets.share`. Give it to `ownerCanHold` of `ShareLink`.
 */
export async function shareOwnerCanHold(
    { db, log }: ShareOwnerServer,
    owner: string | null,
    context: string
): Promise<boolean> {
    if (!owner) return false
    try {
        const user = await db.get('users', owner, { fields: ['role', 'disabled', 'deleted'] })
        // `=== false`: a `db` that may not see a field gives no value for it
        if (user?.disabled !== false || user.deleted !== false) return false
        return user.role !== undefined && HOLDERS.has(user.role)
    } catch (error) {
        log.warn(context, 'share_owner_unreadable', { error: String(error) })
        throw error
    }
}
