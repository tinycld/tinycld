// Deletes the submissions of a web form that are older than the days of its publication. Their files go with them.
import { cron, type Db, jobs, log } from 'ferrobase:server'

const JOB = 'forms.retention'
const DAY = 24 * 60 * 60 * 1000
const BATCH = 200
// Half of the time that one run of a job has
const RUN_BUDGET_MS = 5_000

/** The last row that a run looked at. The next run starts after it, so a row that cannot go is not read again. */
export interface Cursor {
    publication: string
    created: number
    id: string
}

/**
 * Deletes the old submissions that are after `after`. It gives the place where it stopped because `isLate` said so, and
 * null when it reached the end.
 */
export async function prune(
    db: Db,
    now: number,
    after: Cursor | null,
    isLate: () => boolean
): Promise<Cursor | null> {
    let rest: { _gte: string } | { _gt: string } = { _gte: after?.publication ?? '' }
    for (;;) {
        const [found] = await db.find('core/form_publications', {
            where: { id: rest },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: 1,
        })
        if (found === undefined) return null
        const publication = found.id
        const cutoff = now - found.retention_days * DAY
        let last: Cursor =
            after !== null && after.publication === publication
                ? after
                : { publication, created: 0, id: '' }
        for (;;) {
            // Not by an offset: the rows before it go away
            const old = await db.find('core/form_submissions', {
                where: {
                    publication: { _eq: publication },
                    created: { _lt: cutoff },
                    _or: [
                        { created: { _gt: last.created } },
                        { created: { _eq: last.created }, id: { _gt: last.id } },
                    ],
                },
                orderBy: [
                    { field: 'created', direction: 'asc' },
                    { field: 'id', direction: 'asc' },
                ],
                limit: BATCH,
            })
            for (const { id, created } of old) {
                await remove(db, id)
                last = { publication, created, id }
                if (isLate()) return last
            }
            if (old.length < BATCH) break
        }
        // Also with no row: the reads of many links take time too
        if (isLate()) return last
        rest = { _gt: publication }
    }
}

/** A submission that cannot go must not keep the others past their days, so its error is only logged. */
async function remove(db: Db, id: string) {
    try {
        await db.delete('core/form_submissions', id)
    } catch (error) {
        // Another run, or an admin, can delete it first
        if ((await db.get('core/form_submissions', id)) === null) return
        log.error(JOB, 'delete failed', { submission: id, error: String(error) })
    }
}

// A job has full authority: no user is here, and only the days of a publication say which rows go
jobs.define<{ after: Cursor } | null>(JOB, async ({ payload, db }) => {
    const end = Date.now() + RUN_BUDGET_MS
    const next = await prune(db, Date.now(), payload?.after ?? null, () => Date.now() >= end)
    if (next !== null) await jobs.enqueue(JOB, { after: next }, { key: `${JOB}.next` })
})

cron.schedule(JOB, '30 3 * * *', JOB)
