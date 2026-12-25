// The work of the route `validate`. The route loads this file with `import()`. Never give zod itself to `import()`: the
// build then keeps all of zod, which takes 2 MiB of each call.
import type { Db } from 'ferrobase:server'
import { checkSaved } from '@tinycld/core/server/internal/reports/broken'
import { buildHash } from '@tinycld/core/server/internal/reports/build-hash'
import { reportSources } from '@tinycld/core/server/internal/reports/engine/sources'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'
import { shippedParams } from '@tinycld/core/server/internal/reports/shipped-check'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** One call cannot check thousands of large definitions, so it goes on at `next`. */
const PART_MS = 5_000
/** The answer is in the memory of the call, and one report can have 50 problems. */
const MOST_LISTED = 100

const bodySchema = z.object({ after: z.string().optional() })

/** The ids of these reports that the user of `db` can read. No row is read: one can have 128 KiB. */
async function readableIds(db: Pick<Db, 'aggregate'>, ids: string[]): Promise<ReadonlySet<string>> {
    if (ids.length === 0) return new Set()
    const groups = await db.aggregate('core/reports', {
        where: { id: { _in: ids } },
        groupBy: ['id'],
        measures: [{ fn: 'count', as: 'count' }],
    })
    return new Set(groups.map(({ group }) => String(group[0])))
}

/**
 * It checks saved reports after `after` of the body, and writes their marks. Null: the body is not valid. It checks with
 * `db`, which reads all reports. The title and the problems of a report are only for a user of `caller` who can read
 * it, else the answer has its id alone: a draft belongs to its owner, and a problem can quote its definition.
 */
export async function validateSaved(db: Db, caller: Pick<Db, 'aggregate'>, input: unknown) {
    const body = bodySchema.safeParse(input)
    if (!body.success) return null
    const broken: { id: string; title: string; problems: unknown }[] = []
    const end = Date.now() + PART_MS
    const { checked, next } = await checkSaved({
        db,
        sources: reportSources().sources,
        params: shippedParams(providedReports().shipped),
        hash: await buildHash(),
        after: body.data.after ?? '',
        isLate: () => Date.now() >= end,
        onBroken: ({ id, title, mark }) => {
            broken.push({ id, title, problems: mark.problems })
            return broken.length >= MOST_LISTED
        },
    })
    const readable = await readableIds(
        caller,
        broken.map(({ id }) => id)
    )
    const listed = broken.map(report => (readable.has(report.id) ? report : { id: report.id }))
    return { checked, broken: listed, ...(next !== null && { next }) }
}
