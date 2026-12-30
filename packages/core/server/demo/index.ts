/** `db` of a hook or a job, or `ctx.admin.db`. Another `db` cannot see the mark of each user. */
export interface DemoDb {
    get(
        collection: 'users',
        id: string,
        options: { readonly fields: readonly ['demo_package'] }
    ): Promise<{ readonly demo_package?: string | null } | null>
}

/**
 * Whether this user is a demo user: visitors with no account share it. Nothing that they do may leave the server, such as
 * a mail, a push or a webhook. A user who does not exist is none.
 *
 * Ferrobase keeps the mark in `users.demo_package`. A demo user is never an owner, an admin or a superuser.
 */
export async function isDemoUser(db: DemoDb, userId: string): Promise<boolean> {
    const user = await db.get('users', userId, { fields: ['demo_package'] })
    if (user === null) return false
    // With `false`, the mail of a demo user would go out
    if (user.demo_package === undefined) {
        throw new Error('isDemoUser needs a db that reads users.demo_package of each user')
    }
    return user.demo_package !== null
}
