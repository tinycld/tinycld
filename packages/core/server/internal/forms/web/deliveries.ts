// What the destinations of a web form did with its submissions. A live query cannot give it: the row of a run that is not
// finished has all its values, up to 900 KB, and a subscription gives each client all of them. So this gives the newest
// run of each destination in a few short values.
import { type CallerDb, reject, rpc } from 'ferrobase:server'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const MANAGERS: ReadonlySet<string> = new Set(['owner', 'admin'])

const MOST_SUBMISSIONS = 200

const argsSchema = z.object({
    form: z.string(),
    submissions: z.array(z.string()).max(MOST_SUBMISSIONS),
    /** Also the results and the error of each run, for the one submission that a person reads. */
    detail: z.boolean(),
})

/** `unmatched` is a run whose conditions did not match. `skipped` has an action that the server did not do. */
export type DeliveryState = 'delivered' | 'failed' | 'skipped' | 'running' | 'unmatched'

export interface DeliveryRun {
    submission: string
    rule: string
    firedAt: number
    state: DeliveryState
    error?: string | null
    results?: unknown
}

export interface FormDeliveries {
    runs: DeliveryRun[]
}

interface Row {
    submission: string
    rule: string
    firedAt: number
    state: DeliveryState
    error: string | null
    results: string | null
}

/** The newest run of each destination for each submission: SQLite takes the other columns from the row of `max`. */
const readRows = (db: CallerDb, { form, submissions, detail }: z.infer<typeof argsSchema>) =>
    db.read(read => {
        const [run, rule] = [read.alias('run'), read.alias('rule')]
        const of = (name: 'rule' | 'fired_at' | 'finished_at' | 'matched' | 'error') =>
            read.field('core/rule_runs', name)
        const [record, collection, results] = [
            read.field('core/rule_runs', 'record_id'),
            read.field('core/rule_runs', 'collection'),
            read.field('core/rule_runs', 'results'),
        ]
        const ids = read.join(
            submissions.map(id => read.sql`${id}`),
            ', '
        )
        return read.all<Row>(read.sql`
            SELECT ${run}.${record} AS submission, ${run}.${of('rule')} AS rule, max(${run}.${of('fired_at')}) AS firedAt,
                CASE
                    WHEN ${run}.${of('error')} IS NOT NULL THEN 'failed'
                    WHEN ${run}.${of('finished_at')} IS NULL THEN 'running'
                    WHEN NOT ${run}.${of('matched')} THEN 'unmatched'
                    WHEN EXISTS (
                        SELECT 1 FROM json_each(${run}.${results}) AS result
                        WHERE json_extract(result.value, '$.status') NOT IN ('ok', 'skipped')
                    ) THEN 'failed'
                    WHEN EXISTS (
                        SELECT 1 FROM json_each(${run}.${results}) AS result
                        WHERE json_extract(result.value, '$.status') = 'skipped'
                    ) THEN 'skipped'
                    ELSE 'delivered'
                END AS state,
                CASE WHEN ${detail} THEN ${run}.${of('error')} END AS error,
                CASE WHEN ${detail} THEN ${run}.${results} END AS results
            FROM ${read.table('core/rule_runs')} AS ${run}
            JOIN ${read.table('core/rules')} AS ${rule}
                ON ${rule}.${read.field('core/rules', 'id')} = ${run}.${of('rule')}
            WHERE ${run}.${record} IN (${ids})
                AND ${run}.${collection} = 'core/form_submissions'
                AND ${rule}.${read.field('core/rules', 'trigger_ref')} = 'core:form-submitted'
                AND json_extract(${rule}.${read.field('core/rules', 'trigger_config')}, '$.form') = ${form}
            GROUP BY ${run}.${record}, ${run}.${of('rule')}`)
    })

const runOf = ({ error, results, ...run }: Row, detail: boolean): DeliveryRun =>
    detail ? { ...run, error, results: JSON.parse(results ?? '[]') } : run

export const formDeliveries = rpc.define(
    'core.formDeliveries',
    async (args: z.infer<typeof argsSchema>, ctx): Promise<FormDeliveries> => {
        // The read has the rules of the caller too. This says it, and another caller does not see an empty list
        if (!MANAGERS.has(ctx.user.role)) {
            throw reject(
                'not_allowed',
                'Only an owner or an admin can see the deliveries of a form.'
            )
        }
        const { success, data } = argsSchema.safeParse(args)
        if (!success) throw reject('bad_arguments', 'This call is not correct.')
        if (data.submissions.length === 0) return { runs: [] }
        const found = await readRows(ctx.db, data)
        return { runs: found.map(row => runOf(row, data.detail)) }
    }
)
