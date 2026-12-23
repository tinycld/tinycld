// Deletes the submissions of a web form that are older than the days of its publication. Their files go with them.
import { cron, type Db, jobs, log } from 'ferrobase:server'

const JOB = 'forms.retention'
const DAY = 24 * 60 * 60 * 1000
const BATCH = 200
// Half of the time that one run of a job has
const RUN_BUDGET_MS = 5_000
// The write did not happen, and it can pass later: the codes that the client of Ferrobase sends again
const PASSING_CODES = new Set(['storage', 'hook_timeout', 'server_busy'])
// A busy server is often busy for more than one try, so the rows that it left get rounds with a growing wait
const ROUND_WAITS = [1, 5, 15, 60].map(minutes => minutes * 60 * 1000)

/** The last row that a run looked at. The next run starts after it, so a row that cannot go is not read again. */
export interface Cursor {
    publication: string
    created: number
    id: string
}

/** A round goes over all publications once. It takes more than one run when the rows are many. */
interface Round {
    after: Cursor | null
    round: number
    /** The rows that a passing error left in the earlier runs of this round. */
    left: number
}

/**
 * Deletes the old submissions that are after `after`, with one try for each. `next` is the place where it stopped
 * because `isLate` said so, or null when it reached the end. `left` counts the rows that a passing error left.
 */
export async function prune(db: Db, now: number, after: Cursor | null, isLate: () => boolean) {
    let rest: { _gte: string } | { _gt: string } = { _gte: after?.publication ?? '' }
    let left = 0
    for (;;) {
        const [found] = await db.find('core/form_publications', {
            where: { id: rest },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: 1,
        })
        if (found === undefined) return { next: null, left }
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
                if (await remove(db, id)) left++
                last = { publication, created, id }
                if (isLate()) return { next: last, left }
            }
            if (old.length < BATCH) break
        }
        // Also with no row: the reads of many links take time too
        if (isLate()) return { next: last, left }
        rest = { _gt: publication }
    }
}

/**
 * True when a passing error left the row. A submission that cannot go must not keep the others past their days, so an
 * error does not stop the run.
 */
async function remove(db: Db, id: string) {
    try {
        await db.delete('core/form_submissions', id)
    } catch (error) {
        // Another run, or an admin, can delete it first
        if ((await db.get('core/form_submissions', id)) === null) return false
        if (PASSING_CODES.has((error as { code?: string }).code ?? '')) return true
        log.error(JOB, 'delete failed', { submission: id, error: String(error) })
    }
    return false
}

// A job has full authority: no user is here, and only the days of a publication say which rows go
jobs.define<Round | null>(JOB, async ({ payload, db }) => {
    const { after, round, left } = payload ?? { after: null, round: 0, left: 0 }
    const end = Date.now() + RUN_BUDGET_MS
    const run = await prune(db, Date.now(), after, () => Date.now() >= end)
    const total = left + run.left
    // The two keys differ: a round that waits must not swallow the next run of another round
    if (run.next !== null) {
        const more = { after: run.next, round, left: total }
        await jobs.enqueue(JOB, more, { key: `${JOB}.next` })
    } else if (total > 0 && round < ROUND_WAITS.length) {
        const again = { after: null, round: round + 1, left: 0 }
        await jobs.enqueue(JOB, again, { delay: ROUND_WAITS[round], key: `${JOB}.round` })
    } else if (total > 0) {
        log.error(JOB, 'rows were not deleted', { count: total })
    }
})

cron.schedule(JOB, '30 3 * * *', JOB)
