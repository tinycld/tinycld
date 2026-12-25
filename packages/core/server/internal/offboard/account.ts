import type { OffboardContext } from 'ferrobase:server'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'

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
    const levels = await db.find('core/org_pkg_access', { where: { user: { _eq: user.id } } })
    if (levels.length > 0) {
        await db.batch(levels.map(({ id }) => ({ delete: 'core/org_pkg_access', id })))
    }
    deadline.check()
    // The delete itself writes the row too, so a write with no change would only run the `after` hooks of `users` twice.
    // The read takes the full row, because at the pin no filter takes a json field, also not with `_is_null`, and no
    // aggregate takes a field with a read rule, which `metadata` has (G123). The row is not large: `org/user-bounds.ts`
    // checks the texts, and only server code writes `metadata`
    const account = await db.get('users', user.id)
    if (account?.metadata != null) await db.update('users', user.id, { metadata: null })
}
