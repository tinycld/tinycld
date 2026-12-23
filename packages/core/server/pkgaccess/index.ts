export type AccessLevel = 'full' | 'readonly' | 'none'

/**
 * The part of a `db` that finds the level: `db` of a guard, a hook or a job, or `ctx.admin.db`. With the rights of a
 * user (`ctx.db`), it finds only the level of that user, and a manager finds the level of each user.
 */
export interface PackageAccessDb {
    /** `disabled` is absent when the reader may not see it. */
    get(collection: 'users', id: string): Promise<{ readonly disabled?: boolean } | null>
    find(
        collection: 'core/org_pkg_access',
        query: {
            readonly where: {
                readonly user: { readonly _eq: string }
                readonly pkg: { readonly _eq: string }
            }
        }
    ): Promise<readonly { readonly access: AccessLevel }[]>
}

type Operation = 'create' | 'update' | 'delete'

/** The part of `hooks` of `ferrobase:server` that the guard uses. */
export interface PackageAccessHooks {
    guard(
        address: string,
        operation: Operation,
        run: (context: {
            readonly user: { readonly id: string; readonly role: string }
            readonly db: PackageAccessDb
        }) => Promise<void>
    ): void
}

// A role that is not here has no access
const DEFAULT_LEVELS: ReadonlyMap<string, AccessLevel> = new Map([
    ['owner', 'full'],
    ['admin', 'full'],
    ['member', 'full'],
    ['guest', 'none'],
])

/**
 * The level of a user in a package. An owner and an admin always have `full`. A member has `full` and a guest has
 * `none`, and a row of `core/org_pkg_access` changes this. A user who is disabled or gone, or whose role is not known,
 * has `none`. Take the role from the context or from `users`, and not from the payload of a job: it can be old.
 */
export async function packageAccessOf(
    db: PackageAccessDb,
    user: { readonly id: string; readonly role: string },
    pkg: string
): Promise<AccessLevel> {
    const level = DEFAULT_LEVELS.get(user.role)
    if (level === undefined) return 'none'
    // A db that may not see the level of this user does not see `disabled` either. So a hidden row is never `full`.
    const account = await db.get('users', user.id)
    if (account?.disabled !== false) return 'none'
    if (user.role === 'owner' || user.role === 'admin') return level
    const [row] = await db.find('core/org_pkg_access', {
        where: { user: { _eq: user.id }, pkg: { _eq: pkg } },
    })
    return row?.access ?? level
}

/**
 * Refuses each create, update and delete of a user whose level in the package is not `full`. Call it in the server
 * entry of the package, with each collection that a user writes:
 * `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])`. It stops no read.
 *
 * It runs for a write of a client, through `ctx.db` and through `db.as(user)`. It does not run for a write with full
 * authority (`ctx.admin.db`, `db` of a hook or a job), nor for a row that goes with its parent. Code that writes so for
 * a user calls `packageAccessOf` first.
 */
export function guardPackageWrites(
    server: { hooks: PackageAccessHooks; reject: (code: string, message: string) => Error },
    pkg: string,
    addresses: readonly string[]
): void {
    const { hooks, reject } = server
    for (const address of addresses) {
        for (const operation of ['create', 'update', 'delete'] as const) {
            // An error of a read also refuses the write
            hooks.guard(address, operation, async ({ user, db }) => {
                const level = await packageAccessOf(db, user, pkg)
                if (level === 'full') return
                if (level === 'readonly') {
                    throw reject(
                        'package_read_only',
                        `Your access to the ${pkg} package is read-only.`
                    )
                }
                throw reject('package_no_access', `You do not have access to the ${pkg} package.`)
            })
        }
    }
}
