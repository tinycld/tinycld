// The work of the route `validate`. The route loads this file with `import()`. Never give zod itself to `import()`: the
// build then keeps all of zod, which takes 2 MiB of each call.
import type { Db } from 'ferrobase:server'
import { checkSaved } from '@tinycld/core/server/internal/reports/broken'
import { reportSources } from '@tinycld/core/server/internal/reports/engine/sources'
import { providedReports } from '@tinycld/core/server/internal/reports/entries'
import { shippedParams } from '@tinycld/core/server/internal/reports/shipped-check'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** One call cannot check thousands of large definitions, so it goes on at `next`. */
const PART_MS = 5_000
/** The answer is in the memory of the call, and one report can have 50 problems. */
const MOST_LISTED = 100

const bodySchema = z.object({ after: z.string().optional() })

/** It checks saved reports after `after` of the body, and writes their marks. Null: the body is not valid. */
export async function validateSaved(db: Db, input: unknown) {
    const body = bodySchema.safeParse(input)
    if (!body.success) return null
    const broken: { id: string; title: string; problems: unknown }[] = []
    const end = Date.now() + PART_MS
    const { checked, next } = await checkSaved({
        db,
        sources: reportSources().sources,
        params: shippedParams(providedReports().shipped),
        after: body.data.after ?? '',
        isLate: () => Date.now() >= end,
        onBroken: ({ id, title, mark }) => {
            broken.push({ id, title, problems: mark.problems })
            return broken.length >= MOST_LISTED
        },
    })
    return { checked, broken, ...(next !== null && { next }) }
}
