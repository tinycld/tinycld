import type { AggregateDb } from 'ferrobase:server'

/**
 * Those of the users with a row of the level `none` in one of the packages. With no row a user has the level of the role, as
 * the rules of a package decide a read (`mayReadPackage`). The level does not bind an owner or an admin: the caller passes
 * them. Core is no app, so no row names it. `db` needs full authority.
 */
export async function usersOfLevelNone(
    db: Pick<AggregateDb, 'aggregate'>,
    userIds: readonly string[],
    packages: readonly string[]
): Promise<Set<string>> {
    const apps = packages.filter(pkg => pkg !== 'core')
    if (apps.length === 0) return new Set()
    const groups = await db.aggregate('core/org_pkg_access', {
        where: { user: { _in: [...userIds] }, pkg: { _in: apps }, access: { _eq: 'none' } },
        groupBy: ['user'],
        measures: [{ fn: 'count', as: 'rows' }],
    })
    return new Set(groups.map(({ group }) => String(group[0])))
}
