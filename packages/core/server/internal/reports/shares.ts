import { hooks, reject } from 'ferrobase:server'

const MOST_SHARES = 200
/** The most values that `_in` takes. */
const MOST_VALUES = 100

const FIXED = ['report', 'user', 'group_id'] as const

hooks.before('core/report_shares', 'update', ({ record, old, authority }) => {
    if (authority !== 'user') return
    const field = FIXED.find(name => (record[name] ?? null) !== (old[name] ?? null))
    if (field !== undefined) {
        throw reject('read_only', 'Only the role of a share changes. Remove it and add another.', {
            field,
        })
    }
})

// Here, and not in a `before` hook: a write can remove one share and add another. The server has one writer, so no other
// write comes between the count and the commit
hooks.beforeCommit('core/report_shares', async ({ changes, authority, db }) => {
    if (authority !== 'user') return
    // A share that the write deletes and makes again with its id is one change with an old record, which can be of another
    // report. So `old` does not say that the share is there already
    const reports = [
        ...new Set(
            changes.flatMap(({ record, old }) =>
                record?.report === old?.report ? [] : (record?.report ?? [])
            )
        ),
    ]
    for (let start = 0; start < reports.length; start += MOST_VALUES) {
        const counts = await db.aggregate('core/report_shares', {
            where: { report: { _in: reports.slice(start, start + MOST_VALUES) } },
            groupBy: ['report'],
            measures: [{ fn: 'count', as: 'shares' }],
        })
        if (counts.some(({ values }) => Number(values.shares) > MOST_SHARES)) {
            throw reject('too_many_shares', 'A report has at most 200 shares.', { field: 'report' })
        }
    }
})
