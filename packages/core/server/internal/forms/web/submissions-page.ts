// The list of the submissions of a web form. A live query cannot give it: one row has up to 900 KB of answers, and a
// subscription gives each client all of them. So this gives the start of the short texts of a page, and the screen reads
// the one row that it opens.
import { type CallerDb, reject, rpc } from 'ferrobase:server'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin'])

const MOST_ON_PAGE = 100
/** The screen takes the first two of these that have a text. More keys make a page larger for no use. */
const MOST_KEYS = 20
const TEXT_CHARACTERS = 200

/** The place of the last row of a page. Not a count, which moves when a submission comes. */
const cursorSchema = z.object({ created: z.int(), id: z.string() })

const argsSchema = z.object({
    form: z.string(),
    textKeys: z.array(z.string()).max(MOST_KEYS),
    after: cursorSchema.optional(),
    limit: z.int().min(1).max(MOST_ON_PAGE),
})

export interface SubmissionSummary {
    id: string
    created: number
    /** The answers of `textKeys` that are texts, each one cut. */
    texts: Record<string, string>
}

export interface SubmissionsPage {
    submissions: SubmissionSummary[]
    /** `after` of the next page, or null when this is the last one. */
    next: z.infer<typeof cursorSchema> | null
}

interface Row {
    id: string
    created: number
    texts: string
}

/** The rows of one page, and one more when there is a next page. No answer leaves SQLite in full. */
const readRows = (db: CallerDb, { form, textKeys, after, limit }: z.infer<typeof argsSchema>) =>
    db.read(read => {
        const s = read.alias('s')
        const column = (name: 'id' | 'form' | 'answers' | 'created') =>
            read.field('core/form_submissions', name)
        const [created, id] = [column('created'), column('id')]
        const keys = read.join(
            textKeys.map(key => read.sql`${key}`),
            ', '
        )
        const texts =
            textKeys.length === 0
                ? read.sql`'{}'`
                : read.sql`(
                    SELECT json_group_object(a.key, substr(a.value, 1, ${TEXT_CHARACTERS}))
                    FROM json_each(${s}.${column('answers')}) AS a
                    WHERE a.type = 'text' AND a.key IN (${keys})
                )`
        return read.all<Row>(read.sql`
            SELECT ${s}.${id} AS id, ${s}.${created} AS created, ${texts} AS texts
            FROM ${read.table('core/form_submissions')} AS ${s}
            WHERE ${s}.${column('form')} = ${form}
                AND (${after === undefined} OR (${s}.${created}, ${s}.${id}) < (${after?.created ?? 0}, ${after?.id ?? ''}))
            ORDER BY ${s}.${created} DESC, ${s}.${id} DESC
            LIMIT ${limit + 1}`)
    })

/** One page of the submissions of a form, the newest first. */
export const formSubmissions = rpc.define(
    'core.formSubmissions',
    async (args: z.infer<typeof argsSchema>, ctx): Promise<SubmissionsPage> => {
        // The read has the rules of the caller too. This says it, and another caller does not see an empty list
        if (!MANAGERS.has(ctx.user.role)) {
            throw reject(
                'not_allowed',
                'Only an owner or an admin can see the submissions of a form.'
            )
        }
        const { success, data } = argsSchema.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This call is not correct.')
        const rows = await readRows(ctx.db, data)
        const page = rows.slice(0, data.limit)
        const last = page.at(-1)
        const hasNext = rows.length > page.length && last !== undefined
        return {
            submissions: page.map(({ id, created, texts }) => ({
                id,
                created,
                texts: JSON.parse(texts),
            })),
            next: hasNext ? { created: last.created, id: last.id } : null,
        }
    }
)
