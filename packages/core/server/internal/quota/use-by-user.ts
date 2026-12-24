// The list of Settings -> Storage. A live query cannot give it: the order comes from a sum over another collection, and
// a query of all users stops at 10,000 rows.
import { type CallerDb, reject, rpc } from 'ferrobase:server'
import { MAX_BYTES } from '@tinycld/core/server/internal/quota/usage'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin'])

const MOST_ON_PAGE = 100

/** The place of the last user of a page in the order. Not a count, which moves when another user changes. */
const cursorSchema = z.object({ bytes: z.int(), name: z.string(), id: z.string() })

const argsSchema = z.object({
    after: cursorSchema.optional(),
    limit: z.int().min(1).max(MOST_ON_PAGE),
})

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
    next: z.infer<typeof cursorSchema> | null
}

interface Row extends Omit<UserUse, 'disabled'> {
    disabled: number
    /** The name that the screen shows, so that the order is the one that a person sees. */
    title: string
}

/** The rows of one page, and one more when there is a next page. The sums and the order stay in SQLite. */
const readRows = (db: CallerDb, { after, limit }: z.infer<typeof argsSchema>) =>
    db.read(read => {
        const [u, c] = [read.alias('u'), read.alias('c')]
        const owner = read.field('core/storage_usage', 'user')
        const { bytes, name, id } = after ?? { bytes: 0, name: '', id: '' }
        // A JavaScript number does not hold a sum above `MAX_BYTES`
        return read.all<Row>(read.sql`
            WITH used AS (
                SELECT ${c}.${owner} AS person, min(sum(${c}.bytes), ${MAX_BYTES}) AS bytes
                FROM ${read.table('core/storage_usage')} AS ${c}
                WHERE ${c}.${owner} IS NOT NULL
                GROUP BY ${c}.${owner}
            ), list AS (
                SELECT ${u}.id, coalesce(${u}.name, '') AS name, ${u}.email, ${u}.disabled,
                    coalesce(used.bytes, 0) AS bytes,
                    coalesce(nullif(${u}.name, ''), ${u}.email, '') AS title
                FROM ${read.table('users')} AS ${u} LEFT JOIN used ON used.person = ${u}.id
                WHERE ${u}.deleted = 0
            )
            SELECT id, name, email, disabled, bytes, title FROM list
            WHERE ${after === undefined}
                OR bytes < ${bytes}
                OR (bytes = ${bytes} AND (fold(title), id) > (fold(${name}), ${id}))
            ORDER BY bytes DESC, fold(title), id
            LIMIT ${limit + 1}`)
    })

/**
 * One page of the users who are not deleted: the largest use first, then by the name that the screen shows, with no
 * difference for a capital, then by the id.
 */
export const storageUseByUser = rpc.define(
    'core.storageUseByUser',
    async (args: z.infer<typeof argsSchema>, ctx): Promise<UseByUserPage> => {
        // The read has the rules of the caller. Another caller reads only the own counter, and the list would then say
        // that the others use nothing.
        if (!MANAGERS.has(ctx.user.role)) {
            throw reject('not_allowed', 'Only an owner or an admin can see the use of each user.')
        }
        const { success, data } = argsSchema.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This call is not correct.')
        const rows = await readRows(ctx.db, data)
        const page = rows.slice(0, data.limit)
        const last = page.at(-1)
        const hasNext = rows.length > page.length && last !== undefined
        return {
            users: page.map(({ id, name, email, disabled, bytes }) => ({
                id,
                name,
                email,
                disabled: disabled === 1,
                bytes,
            })),
            next: hasNext ? { bytes: last.bytes, name: last.title, id: last.id } : null,
        }
    },
    { scope: 'read' }
)
