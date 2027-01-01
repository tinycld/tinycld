// For a unit test with a fake database: the answer of `aggregate` to the questions about `users`.

interface User {
    id: string
    name?: string
    role?: string | null
    disabled?: boolean
    deleted?: boolean
}

export type Asked = Readonly<Record<string, { _eq?: unknown; _in?: readonly unknown[] }>>

/**
 * `aggregate` over the users that `find` gives now. It knows only a filter on fields with `_eq` and `_in`, and one group for
 * each user.
 *
 *     const db = { get, aggregate: aggregateUsers(() => [{ id: 'ada', role: 'admin' }]) }
 */
export const aggregateUsers =
    (find: () => readonly User[]) =>
    async (
        collection: string,
        { where, groupBy }: { where: Asked; groupBy: readonly string[] }
    ) => {
        // No user of these tests has a level in a package
        if (collection === 'core/org_pkg_access') return []
        if (collection !== 'users') throw new Error(`the test has no aggregate of ${collection}`)
        // As the server
        if (groupBy.includes('role')) throw new Error('role has a read rule, so it is no group')
        return find()
            .map(user => ({ disabled: false, deleted: false, ...user }) as Record<string, unknown>)
            .filter(user =>
                Object.entries(where).every(([field, { _eq, _in }]) =>
                    _in ? _in.includes(user[field]) : user[field] === _eq
                )
            )
            .map(user => ({
                group: groupBy.map(field => user[field] ?? null),
                values: { count: 1 },
            }))
    }
