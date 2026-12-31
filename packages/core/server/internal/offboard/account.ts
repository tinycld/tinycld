import type { OffboardContext } from 'ferrobase:server'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'

const LEVELS_PART = 500

/**
 * What core has of a user who is deleted and that is access, or that says nothing about old work: the levels of access to
 * the packages, and `metadata` of the row in `users`. The name and the avatar stay beside the work of the person.
 *
 * Ferrobase takes the rest away in the same transaction: the sessions, tokens, app passwords, invites, memberships of
 * groups, the second factor and the devices. `offboard.test.ts` has the list of what goes and what stays.
 *
 * `db` has full authority, so the delete rule of `core/org_pkg_access`, the field rule of `metadata` and the
 * `beforeCommit` hooks do not run, and the audit log gets no entry. That is safe: Ferrobase checked in this transaction
 * that the caller can delete the user, and each write uses only the id of that user.
 */
export async function offboardAccount({
    user,
    db,
    deadline,
}: Pick<OffboardContext, 'user' | 'db'> & {
    deadline: Pick<OffboardDeadline, 'check'>
}): Promise<void> {
    // Each part deletes its rows, so the next read gives the rest
    for (let isDone = false; !isDone; ) {
        const levels = await db.find('core/org_pkg_access', {
            where: { user: { _eq: user.id } },
            fields: ['id'],
            limit: LEVELS_PART,
        })
        if (levels.length > 0) {
            await db.batch(levels.map(({ id }) => ({ delete: 'core/org_pkg_access', id })))
        }
        deadline.check()
        isDone = levels.length < LEVELS_PART
    }
    // The delete itself writes the row too, so a write with no change would only run the `after` hooks of `users` twice
    const account = await db.get('users', user.id, { fields: ['metadata'] })
    if (account?.metadata != null) await db.update('users', user.id, { metadata: null })
}
