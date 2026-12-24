import type { OffboardContext } from 'ferrobase:server'

/** The most operations of one batch. */
const MOST_OPERATIONS = 100

/**
 * What core has of a user who is deleted and that is access, or that says nothing about old work: the levels of access to
 * the packages, and `metadata` of the row in `users`. The name and the avatar stay beside the work of the person.
 *
 * Ferrobase takes the rest away in the same transaction: the sessions, tokens, app passwords, invites, memberships of
 * groups, the second factor and the devices. `offboard.test.ts` has the list of what goes and what stays.
 */
export async function offboardAccount({
    user,
    db,
}: Pick<OffboardContext, 'user' | 'db'>): Promise<void> {
    const levels = await db.find('core/org_pkg_access', { where: { user: { _eq: user.id } } })
    for (let start = 0; start < levels.length; start += MOST_OPERATIONS) {
        const page = levels.slice(start, start + MOST_OPERATIONS)
        await db.batch(page.map(({ id }) => ({ delete: 'core/org_pkg_access', id })))
    }
    // The delete itself writes the row too, so a write with no change would only run the `after` hooks of `users` twice
    const account = await db.get('users', user.id)
    if (account?.metadata != null) await db.update('users', user.id, { metadata: null })
}
