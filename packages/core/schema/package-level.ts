// copy-of: @tinycld/core/schema/package-level.ts
// The level `none` of a user in a package, as a term of a read rule. A package copies this file to
// `schema/package-level.ts`, and adds `mayReadPackage` to each read rule with `and`.
import {
    and,
    eq,
    exists,
    inList,
    not,
    or,
    peerCollection,
    type RuleExpr,
    user,
} from '@ferrobase/client/schema'

const levels = peerCollection('core/org_pkg_access', ['user', 'pkg', 'access'])

/**
 * False only for a user with a row of the level `none` in `pkg`. An owner and an admin always pass. With no row it is
 * true, also for a guest and for a visitor: the rest of the rule decides, so it is no rule by itself.
 *
 * It counts 1 against the 8 `exists` of a rule. `pkg` is the name of the package in its manifest. A wrong name refuses
 * nobody.
 */
export function mayReadPackage(pkg: string): RuleExpr {
    const isRefused = exists(levels, row =>
        and(eq(row.user, user.id), eq(row.pkg, pkg), eq(row.access, 'none'))
    )
    return or(inList(user.role, ['owner', 'admin']), not(isRefused))
}
