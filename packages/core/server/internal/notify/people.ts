import type { ReadDb } from 'ferrobase:server'
import type { Reader } from '@tinycld/core/server/internal/notify/kinds'

/** A read with no limit fails above 10,000 rows. */
const PAGE = 500
/** The most values of one `_in`. */
const MOST_IDS = 100

type Users = Pick<ReadDb, 'find'>
interface Lists {
    role?: { _in: string[] }
    ids?: string[]
}

async function readAll(db: Users, { role, ids }: Lists, pageSize: number): Promise<Reader[]> {
    const found: Reader[] = []
    for (let last = ''; ; ) {
        const page = await db.find('users', {
            where: {
                // The id of an account is never empty, so the first page starts at the first one
                id: ids === undefined ? { _gt: last } : { _gt: last, _in: ids },
                ...(role === undefined ? {} : { role }),
                // Ferrobase also disables a deleted user. This is a second guard, and no test can see it alone
                deleted: { _eq: false },
                disabled: { _eq: false },
            },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: pageSize,
        })
        // A field with a read rule can be absent. With full authority it is there, and a default must give no access
        for (const { id, role: name = '', disabled = true } of page) {
            found.push({ id, role: name, disabled })
        }
        const end = page.at(-1)
        if (end === undefined || page.length < pageSize) return found
        last = end.id
    }
}

/**
 * The users of these roles and of these ids, without the deleted and the disabled ones, each one time. A list that is
 * absent limits nothing, and an empty list is nobody. `db` needs full authority. A test gives a small `pageSize`, because
 * each user that it makes has a slow hash of a password.
 */
export async function activeUsers(
    db: Users,
    { roles, ids }: { roles?: string[]; ids?: string[] },
    pageSize = PAGE
): Promise<Reader[]> {
    if (roles?.length === 0) return []
    const role = roles === undefined ? undefined : { _in: roles }
    if (ids === undefined) return readAll(db, { role }, pageSize)
    const each = [...new Set(ids)]
    const found: Reader[] = []
    for (let start = 0; start < each.length; start += MOST_IDS) {
        const batch = each.slice(start, start + MOST_IDS)
        found.push(...(await readAll(db, { role, ids: batch }, pageSize)))
    }
    return found
}
