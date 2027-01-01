import type { RouteContext } from 'ferrobase:server'
import type { DrillTargets } from '@tinycld/core/server/internal/reports/engine/run/drill'

const MOST_KEYS = 100

/** The shipped reports that the reader can open now, by their keys. The read rules of the reader leave out the others. */
export const drillTargetsOf =
    ({ db }: Pick<RouteContext, 'db'>): DrillTargets =>
    async keys => {
        const rows = await db.find('core/reports', {
            where: { shipped_key: { _in: [...keys] } },
            fields: ['title', 'shipped_key'],
            // At most one report for each key, and `_in` takes no more
            limit: MOST_KEYS,
        })
        return new Map(
            rows.flatMap(({ id, title, shipped_key }) =>
                shipped_key ? [[shipped_key, { reportId: id, title }] as const] : []
            )
        )
    }
