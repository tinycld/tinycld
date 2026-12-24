// The list of Settings -> Storage. A live query cannot give it: the order comes from a sum over another collection, and
// a query of all users stops at 10,000 rows.
import { type ReadDb, reject, rpc } from 'ferrobase:server'
import { and, eq, gt, isNull, not } from '@ferrobase/client/filter'
import { MAX_BYTES } from '@tinycld/core/server/internal/quota/usage'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { fields } from '../../ferrobase-fields'

const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin'])

const MOST_ON_PAGE = 100

/** The place of the last user of a page in the order. Not a count, which moves when another user changes. */
const cursorSchema = z.object({ bytes: z.int(), name: z.string(), id: z.string() })

const argsSchema = z.object({
    after: cursorSchema.optional(),
    limit: z.int().min(1).max(MOST_ON_PAGE),
})

type Place = z.infer<typeof cursorSchema>

export interface UserUse {
    id: string
    name: string
    /** Null for a user with no email. */
    email: string | null
    disabled: boolean
    /** The bytes in all packages. */
    bytes: number
}

export interface UseByUserPage {
    users: UserUse[]
    /** `after` of the next page, or null when this is the last one. */
    next: Place | null
}

const user = fields.users
const usage = fields['core/storage_usage']

const ROWS_AT_ONCE = 1000

// A call has 16 MiB and 10 s. It worked with 40,000 users who each had 3 counters, and the memory ended it at 60,000. So
// this is half of what works. The refusal has a reason of its own, because the end of the memory tells the screen nothing.
const MOST_USERS = 20_000
const MOST_COUNTERS = 100_000

function refuseAbove(most: number, count: number): void {
    if (count <= most) return
    throw reject('too_many_users', 'This organization has too many users for this list.')
}

/** All rows, in parts by id. `read` gives the rows after an id. */
async function* inParts<Row extends { id: string }>(read: (after: string) => Promise<Row[]>) {
    let rows: Row[]
    let after = ''
    do {
        rows = await read(after)
        yield rows
        after = rows.at(-1)?.id ?? after
    } while (rows.length === ROWS_AT_ONCE)
}

const byId = [{ field: 'id', direction: 'asc' }] as const

/** The sum of each user who has a counter. */
async function sumsByUser(db: ReadDb): Promise<Map<string, number>> {
    const sums = new Map<string, number>()
    const parts = inParts(after =>
        db.find('core/storage_usage', {
            where: and(not(isNull(usage.user)), gt(usage.id, after)),
            orderBy: byId,
            limit: ROWS_AT_ONCE,
        })
    )
    let count = 0
    for await (const counters of parts) {
        count += counters.length
        refuseAbove(MOST_COUNTERS, count)
        for (const counter of counters) {
            const owner = String(counter.user)
            // A JavaScript number does not hold a larger sum
            sums.set(owner, Math.min((sums.get(owner) ?? 0) + counter.bytes, MAX_BYTES))
        }
        // Also a deleted user has a sum
        refuseAbove(MOST_USERS, sums.size)
    }
    return sums
}

const compareText = (a: string, b: string) => {
    if (a === b) return 0
    return a < b ? -1 : 1
}

const comparePlaces = (a: Place, b: Place) =>
    b.bytes - a.bytes ||
    compareText(a.name.toLowerCase(), b.name.toLowerCase()) ||
    compareText(a.id, b.id)

/** The name that the screen shows, so that the order is the one that a person sees. */
const placeOf = ({ bytes, name, email, id }: UserUse): Place => ({
    bytes,
    name: name || email || '',
    id,
})

const compareUsers = (a: UserUse, b: UserUse) => comparePlaces(placeOf(a), placeOf(b))

/**
 * One page. It reads all counters and all users for each call, because the record calls cannot give an order by a sum.
 * At the next pin raise, one ordered statement of `read.sql` takes the place of this body and of the functions that only
 * it uses ("Next pin raise" in `FERROBASE-GAPS.md`).
 *
 * `db` needs full authority.
 */
async function readPage(
    db: ReadDb,
    { after, limit }: z.infer<typeof argsSchema>
): Promise<UseByUserPage> {
    const sums = await sumsByUser(db)
    const parts = inParts(last =>
        db.find('users', {
            where: and(eq(user.deleted, false), gt(user.id, last)),
            orderBy: byId,
            limit: ROWS_AT_ONCE,
        })
    )
    // Only the first ones are kept. One more than the page tells if there is a next page
    let first: UserUse[] = []
    let count = 0
    for await (const rows of parts) {
        count += rows.length
        refuseAbove(MOST_USERS, count)
        const found = rows.map(({ id, name, email, disabled }) => ({
            id,
            name,
            email: email ?? null,
            disabled: disabled === true,
            bytes: sums.get(id) ?? 0,
        }))
        const later = after ? found.filter(row => comparePlaces(placeOf(row), after) > 0) : found
        first = [...first, ...later].sort(compareUsers).slice(0, limit + 1)
    }
    const users = first.slice(0, limit)
    const last = users.at(-1)
    return { users, next: first.length > limit && last ? placeOf(last) : null }
}

/**
 * One page of the users who are not deleted: the largest use first, then by the name that the screen shows, with no
 * difference for a capital, then by the id.
 */
export const storageUseByUser = rpc.define(
    'core.storageUseByUser',
    async (args: z.infer<typeof argsSchema>, ctx): Promise<UseByUserPage> => {
        if (!MANAGERS.has(ctx.user.role)) {
            throw reject('not_allowed', 'Only an owner or an admin can see the use of each user.')
        }
        const { success, data } = argsSchema.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This call is not correct.')
        // Full authority: `ctx.db` would test the rules of each row, and they give the same answer for all of them. It
        // is safe: an owner and an admin may read each counter and each of these fields of `users`, and the check above
        // lets only them pass.
        return readPage(ctx.admin.db, data)
    },
    { scope: 'read' }
)
