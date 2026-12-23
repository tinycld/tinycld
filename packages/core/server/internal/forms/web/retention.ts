// Deletes the submissions of a web form that are older than the days of its publication. Their files go with them.
import { cron, type Db, jobs, log } from 'ferrobase:server'

const JOB = 'forms.retention'
const DAY = 24 * 60 * 60 * 1000
const BATCH = 200
// Half of the time that one run of a job has
const RUN_BUDGET_MS = 5_000
const TRIES = 5
// The write did not happen, and it can pass at the next try: the codes that the client of Ferrobase sends again
const PASSING_CODES = new Set(['storage', 'hook_timeout', 'server_busy'])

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
    let handled = 0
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
                // The first row of a run is not left for the next one, so that each run goes on
                if (!(await remove(db, id, isLate, handled > 0))) return last
                handled++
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

/**
 * A submission that cannot go must not keep the others past their days, so its error is only logged. False when the
 * run got late between the tries and `mayWait`: the row then waits for the next run.
 */
async function remove(db: Db, id: string, isLate: () => boolean, mayWait: boolean) {
    for (let attempt = 1; ; attempt++) {
        try {
            await db.delete('core/form_submissions', id)
            return true
        } catch (error) {
            // Another run, or an admin, can delete it first
            if ((await db.get('core/form_submissions', id)) === null) return true
            const isPassing = PASSING_CODES.has((error as { code?: string }).code ?? '')
            if (isPassing && attempt < TRIES && !isLate()) continue
            if (isPassing && mayWait && isLate()) return false
            log.error(JOB, 'delete failed', { submission: id, error: String(error) })
            return true
        }
    }
}

// A job has full authority: no user is here, and only the days of a publication say which rows go
jobs.define<{ after: Cursor } | null>(JOB, async ({ payload, db }) => {
    const end = Date.now() + RUN_BUDGET_MS
    const next = await prune(db, Date.now(), payload?.after ?? null, () => Date.now() >= end)
    if (next !== null) await jobs.enqueue(JOB, { after: next }, { key: `${JOB}.next` })
})

cron.schedule(JOB, '30 3 * * *', JOB)
