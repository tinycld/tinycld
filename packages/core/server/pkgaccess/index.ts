import type { ReadDb } from 'ferrobase:server'
import {
    type AccessLevel,
    grantOf,
    type PackageGrant,
} from '@tinycld/core/shared/internal/lib/package-access'

export type { AccessLevel, PackageGrant }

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

type Operation = 'create' | 'update' | 'delete'
type Row = Readonly<Record<string, unknown>>

/** The part of `hooks` of `ferrobase:server` that the guard uses. */
export interface PackageAccessHooks {
    guard(
        address: string,
        operation: Operation,
        run: (context: {
            readonly user: { readonly id: string }
            readonly db: ReadDb
            /** The row of a create, the fields of an update, null for a delete. */
            readonly values?: Row | null
            /** The row before an update or a delete. */
            readonly old?: Row | null
        }) => Promise<void>
    ): void
}

/**
 * Whether a share gives the user the right to write this row: a share of the row or of what holds it, with a role that
 * writes. Only `true` permits. `db` reads with the rights of the user.
 */
export type ShareCheck = (
    row: Row,
    context: { readonly user: { readonly id: string }; readonly db: ReadDb }
) => boolean | Promise<boolean>

/** By address, then by operation: the writes that a share can permit to a guest. */
export type ShareChecks = Readonly<Record<string, Partial<Readonly<Record<Operation, ShareCheck>>>>>

/**
 * The level of a user in a package, or `shared` for a guest with no row, who can use there what people shared with
 * them. An owner and an admin always have `full`. A member has `full`, and a row of `core/org_pkg_access` changes the
 * level of a member and of a guest. A user who is disabled or gone, or whose role is not known, has `none`. The role is
 * the one in `users`: server code can hold an old one, or give another one to `db.as`.
 *
 * `db` must see the row of the level: give one with full authority, or the `db` of the user that you ask about. With a
 * `db` that sees the role of a guest and not their row, the answer is `shared` also when the row says `none`.
 */
export async function packageGrantOf(
    db: PackageAccessDb,
    user: { readonly id: string },
    pkg: string
): Promise<PackageGrant> {
    const account = await db.get('users', user.id, { fields: ['role', 'disabled'] })
    // A db that may not see the level of this user does not see these fields either. So a hidden row is never `full`.
    if (account?.disabled !== false) return 'none'
    const { role } = account
    // No row can change these, so there is no read of one
    if (role !== 'member' && role !== 'guest') return grantOf(role)
    const [row] = await db.find('core/org_pkg_access', {
        where: { user: { _eq: user.id }, pkg: { _eq: pkg } },
        fields: ['access'],
        limit: 1,
    })
    return grantOf(role, row?.access)
}

/** As `packageGrantOf`, with `none` for a guest with no row: for code that asks for a level of the whole package. */
export async function packageAccessOf(
    db: PackageAccessDb,
    user: { readonly id: string },
    pkg: string
): Promise<AccessLevel> {
    const grant = await packageGrantOf(db, user, pkg)
    return grant === 'shared' ? 'none' : grant
}

function refusal(reject: Reject, pkg: string, grant: PackageGrant) {
    if (grant === 'readonly') {
        return reject('package_read_only', `Your access to the ${pkg} package is read-only.`)
    }
    return reject('package_no_access', `You do not have access to the ${pkg} package.`)
}

/**
 * Throws the refusal for the user when the level in the package is not `full`. For code that writes for a user with
 * full authority: `await requirePackageWrite({ db: ctx.admin.db, reject }, ctx.user, 'widgets')`.
 *
 * A guest with no row passes only when `share` gives `true`: it asks the `ShareCheck` of the package for each row that
 * the code writes.
 */
export async function requirePackageWrite(
    { db, reject }: { db: PackageAccessDb; reject: Reject },
    user: { readonly id: string },
    pkg: string,
    share?: () => boolean | Promise<boolean>
): Promise<void> {
    const grant = await packageGrantOf(db, user, pkg)
    if (grant === 'full') return
    if (grant === 'shared' && (await share?.()) === true) return
    throw refusal(reject, pkg, grant)
}

/**
 * A read of a field that the row does not have throws. A create has only the fields that the user sent, and a query with
 * `_eq: undefined` can match the share of another row.
 */
const strictRow = (row: Row): Row =>
    new Proxy(row, {
        get(fields, key) {
            // A field with the value `undefined` is absent too, and so is a name that each object inherits
            const isInherited = key in Object.prototype && !Object.hasOwn(fields, key)
            const value = isInherited ? undefined : Reflect.get(fields, key)
            if (typeof key === 'string' && value === undefined) {
                throw new Error(`the share function reads "${key}", which the row does not have`)
            }
            return value
        },
    })

/** The rows that a write acts on: the row before it and the row after it. Null when one of them is not known. */
function rowsOf(operation: Operation, values?: Row | null, old?: Row | null): Row[] | null {
    if (operation === 'create') return values ? [values] : null
    if (!old) return null
    if (operation === 'delete') return [old]
    if (!values) return null
    // An update that sets nothing has one row to ask about
    return Object.keys(values).length > 0 ? [old, { ...old, ...values }] : [old]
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
 * A guest with no row can write nothing, except where `ofShares` names a `ShareCheck` for the collection and the
 * operation. It must give `true` for the row before and after the write. Name a write only when its rule needs a share:
 * never the create of a thing of its own, nor a share or a link. With `ofShares`, the manifest fills the slot
 * `core.guestShares`, and the app then opens the package for such a guest.
 *
 * It runs for a write of a client, through `ctx.db` and through `db.as(user)`. It does not run for a write with full
 * authority (`ctx.admin.db`, `db` of a hook or a job, the system writes of a Rust peer), nor for a row that goes with
 * its parent. Code that writes so for a user calls `requirePackageWrite` first.
 */
export function guardPackageWrites(
    { hooks, reject }: { hooks: PackageAccessHooks; reject: Reject },
    pkg: string,
    addresses: readonly string[],
    {
        ofPeers = [],
        ofShares = {},
    }: { readonly ofPeers?: readonly string[]; readonly ofShares?: ShareChecks } = {}
): void {
    for (const address of Object.keys(ofShares)) {
        if (!addresses.includes(address) && !ofPeers.includes(address)) {
            throw new Error(
                `the package "${pkg}" names "${address}" in \`ofShares\`, and does not guard it`
            )
        }
    }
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
            const check = ofShares[address]?.[operation]
            // Only a guest with no row comes here. So `values` and `old` are read for nobody else: `package-guards`
            // counts a guard that looks at them for a member as no guard
            type Write = Parameters<Parameters<PackageAccessHooks['guard']>[2]>[0]
            const isShared = async (context: Write) => {
                const rows = check && rowsOf(operation, context.values, context.old)
                if (!rows) return false
                const { user, db } = context
                for (const row of rows) {
                    if ((await check(strictRow(row), { user, db })) !== true) return false
                }
                return true
            }
            // An error of a read also refuses the write
            const run = (context: Write) =>
                requirePackageWrite({ db: context.db, reject }, context.user, pkg, () =>
                    isShared(context)
                )
            // `pnpm run check` runs such a guard for a guest over an empty database
            hooks.guard(address, operation, Object.assign(run, { hasShare: check !== undefined }))
        }
    }
}
