import { type AccessLevel, accessOf } from '@tinycld/core/shared/internal/lib/package-access'

export type { AccessLevel }

/**
 * The part of a `db` that finds the level: `db` of a guard, a hook or a job, or `ctx.admin.db`. With the rights of a
 * user (`ctx.db`), it finds only the level of that user, and a manager finds the level of each user.
 */
export interface PackageAccessDb {
    /** A field is absent when the reader may not see it. */
    get(
        collection: 'users',
        id: string,
        options: { readonly fields: readonly ['role', 'disabled'] }
    ): Promise<{ readonly role?: string; readonly disabled?: boolean } | null>
    find(
        collection: 'core/org_pkg_access',
        query: {
            readonly where: {
                readonly user: { readonly _eq: string }
                readonly pkg: { readonly _eq: string }
            }
            readonly fields: readonly ['access']
            readonly limit: 1
        }
    ): Promise<readonly { readonly access: AccessLevel }[]>
}

/** `reject` of `ferrobase:server`. */
type Reject = (code: string, message: string) => Error

/** The part of `hooks` of `ferrobase:server` that the guard uses. */
export interface PackageAccessHooks {
    guard(
        address: string,
        operation: 'create' | 'update' | 'delete',
        run: (context: {
            readonly user: { readonly id: string }
            readonly db: PackageAccessDb
        }) => Promise<void>
    ): void
}

/**
 * The level of a user in a package. An owner and an admin always have `full`. A member has `full` and a guest has
 * `none`, and a row of `core/org_pkg_access` changes this. A user who is disabled or gone, or whose role is not known,
 * has `none`. The role is the one in `users`: server code can hold an old one, or give another one to `db.as`.
 */
export async function packageAccessOf(
    db: PackageAccessDb,
    user: { readonly id: string },
    pkg: string
): Promise<AccessLevel> {
    const account = await db.get('users', user.id, { fields: ['role', 'disabled'] })
    // A db that may not see the level of this user does not see these fields either. So a hidden row is never `full`.
    if (account?.disabled !== false) return 'none'
    const { role } = account
    // No row can change these, so there is no read of one
    if (role !== 'member' && role !== 'guest') return accessOf(role)
    const [row] = await db.find('core/org_pkg_access', {
        where: { user: { _eq: user.id }, pkg: { _eq: pkg } },
        fields: ['access'],
        limit: 1,
    })
    return accessOf(role, row?.access)
}

/**
 * Throws the refusal for the user when the level in the package is not `full`. For code that writes for a user with
 * full authority: `await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'widgets')`.
 */
export async function requirePackageWrite(
    { db, reject }: { db: PackageAccessDb; reject: Reject },
    user: { readonly id: string },
    pkg: string
): Promise<void> {
    const level = await packageAccessOf(db, user, pkg)
    if (level === 'full') return
    if (level === 'readonly') {
        throw reject('package_read_only', `Your access to the ${pkg} package is read-only.`)
    }
    throw reject('package_no_access', `You do not have access to the ${pkg} package.`)
}

/**
 * Refuses each create, update and delete of a user whose level in the package is not `full`. Call it in the server
 * entry of the package, with each collection that a user writes:
 * `guardPackageWrites({ hooks, reject }, 'widgets', ['widgets/parts', 'widgets/tools'])`. It stops no read: for the
 * reads, a rule uses `mayReadPackage` (`schema/package-level.ts`).
 *
 * `ofPeers` has the collections of a required peer that a user writes for this package, such as those of a Rust
 * package: `{ ofPeers: ['sprockets/boxes'] }`. The level is that of `pkg`. A collection of core, of the users and of
 * `pkg` itself is refused here, and Ferrobase refuses one of a package that is no required peer.
 *
 * It runs for a write of a client, through `ctx.db` and through `db.as(user)`. It does not run for a write with full
 * authority (`ctx.admin.db`, `db` of a hook or a job, the system writes of a Rust peer), nor for a row that goes with
 * its parent. Code that writes so for a user calls `requirePackageWrite` first.
 */
export function guardPackageWrites(
    { hooks, reject }: { hooks: PackageAccessHooks; reject: Reject },
    pkg: string,
    addresses: readonly string[],
    { ofPeers = [] }: { readonly ofPeers?: readonly string[] } = {}
): void {
    for (const address of addresses) {
        // With a wrong name, no row would ever match, and each member would write
        if (!address.startsWith(`${pkg}/`)) {
            throw new Error(
                `the package "${pkg}" cannot guard "${address}": the address must start with "${pkg}/", or be in \`ofPeers\``
            )
        }
    }
    for (const address of ofPeers) {
        // The level of one package must not close the users or a collection that each package uses
        const [owner, collection] = address.split('/')
        if (!collection || owner === 'core' || owner === pkg) {
            throw new Error(
                `the package "${pkg}" cannot guard "${address}" in \`ofPeers\`: it takes \`<peer>/<collection>\`, not core`
            )
        }
    }
    for (const address of [...addresses, ...ofPeers]) {
        for (const operation of ['create', 'update', 'delete'] as const) {
            // An error of a read also refuses the write
            hooks.guard(address, operation, ({ user, db }) =>
                requirePackageWrite({ db, reject }, user, pkg)
            )
        }
    }
}
