import type { AggregateDb } from 'ferrobase:server'
import {
    type AskIds,
    idParts,
    idsOf,
    MOST_IDS,
    rangeOf,
} from '@tinycld/core/server/internal/notify/bounded-ids'
import { groupsOf } from '@tinycld/core/server/internal/notify/groups'
import type { Reader } from '@tinycld/core/server/internal/notify/kinds'
import { ROLE_ORDER } from '@tinycld/core/shared/lib/roles'

/** The most values of one `_in`. */
const MOST_VALUES = 100

type Users = Pick<AggregateDb, 'aggregate'>
interface Lists {
    roles?: readonly string[]
    ids?: readonly string[]
}

const activeOf =
    (db: Users, { roles, ids }: Lists): AskIds =>
    (ranges, query) => {
        const where = {
            // Ferrobase also disables a deleted user. This is a second guard, and no test can see it alone
            deleted: { _eq: false },
            disabled: { _eq: false },
            ...(roles !== undefined && { role: { _in: roles } }),
            ...(ids !== undefined && { id: { _in: ids } }),
        }
        return db.aggregate('users', { ...query, where: { _and: [where, ...ranges] } })
    }

/**
 * The users of these roles and of these ids, without the deleted and the disabled ones, each one time. A list that is
 * absent limits nothing, and an empty list is nobody. `db` needs full authority.
 *
 * It reads no row of `users`: a user can write large texts for the avatar, and a group of them would end the job. An
 * aggregate cannot give the role, because the field has a read rule. But it can filter by it, so each role is a read.
 *
 * Only a test gives another `most`: each account of a test costs the hash of a password.
 */
export async function activeUsers(
    db: Users,
    { roles, ids }: Lists,
    most = MOST_IDS
): Promise<Reader[]> {
    if (roles?.length === 0) return []
    const lists = ids === undefined ? [undefined] : [...groupsOf([...new Set(ids)], MOST_VALUES)]
    const found: Reader[] = []
    for (const some of lists) {
        const ask = activeOf(db, { roles, ids: some })
        // At most 100 ids are one part, without the count of `idParts`. A delivery to one user reads this each time
        const parts = some === undefined ? idParts(ask, most) : [await idsOf(ask)]
        for await (const part of parts) {
            if (part.length === 0) continue
            const roleOf = new Map<string, string>()
            const range = rangeOf(part[0], part[part.length - 1])
            for (const role of roles ?? ROLE_ORDER) {
                if (part.every(id => roleOf.has(id))) break
                const same = await idsOf(activeOf(db, { roles: [role], ids: some }), [range])
                for (const id of same) roleOf.set(id, role)
            }
            // A role that changes between two reads can be absent. An empty one gives no access
            for (const id of part) found.push({ id, role: roleOf.get(id) ?? '', disabled: false })
        }
    }
    return found
}
