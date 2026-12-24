// Deletes the submissions of a web form that are older than the days of its publication. Their files go with them.
//
// A submission can be 900 KB, and a run of a job has 16 MiB. So the job reads ids only, and deletes one row at a time.
import { cron, type Db, jobs, log } from 'ferrobase:server'
import { oldOf } from '@tinycld/core/server/internal/forms/web/old-submissions'
import {
    clearRetentionFaults,
    reportRetentionFault,
} from '@tinycld/core/server/internal/forms/web/retention-notice'
import { idPartsOf } from '@tinycld/core/server/internal/ids'

const JOB = 'forms.retention'
// Half of the time that one run of a job has
const RUN_BUDGET_MS = 5_000
// The write did not happen, and it can pass later: the codes that the client of Ferrobase sends again
const PASSING_CODES = new Set(['storage', 'hook_timeout', 'server_busy'])
// A busy server is often busy for more than one try, so the rows that it left get rounds with a growing wait
const ROUND_WAITS = [1, 5, 15, 60].map(minutes => minutes * 60 * 1000)

/** The last row that a run looked at. The next run starts after it, so a row that cannot go is not read again. */
export interface Cursor {
    publication: string
    id: string
}

/** A round goes over all publications once. It takes more than one run when the rows are many. */
interface Round {
    after: Cursor | null
    round: number
    /** The rows that a passing error left in the earlier runs of this round. */
    left: number
}

/** Why rows of a publication stay. A `passing` fault can end in a later round. */
export type Fault = 'passing' | 'refused'

/**
 * Deletes the old submissions that are after `after`, with one try for each. `next` is the place where it stopped
 * because `isLate` said so, or null when it reached the end. `left` counts the rows that a passing error left. A read
 * of one publication that fails counts as one such row, and does not stop the publications after it.
 */
export async function prune(
    db: Db,
    now: number,
    after: Cursor | null,
    isLate: () => boolean,
    onFault: (publication: string, fault: Fault) => void = () => {}
) {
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
        let last: Cursor =
            after !== null && after.publication === publication ? after : { publication, id: '' }
        const where = {
            ...oldOf(publication, found.retention_days, now),
            ...(last.id !== '' && { id: { _gt: last.id } }),
        }
        try {
            for await (const ids of idPartsOf(db, 'core/form_submissions', where)) {
                for (const id of ids) {
                    const fault = await remove(db, id)
                    if (fault !== null) onFault(publication, fault)
                    if (fault === 'passing') left++
                    last = { publication, id }
                    if (isLate()) return { next: last, left }
                }
            }
        } catch (error) {
            log.warn(JOB, 'the old submissions of a link could not be read', {
                publication,
                error: String(error),
            })
            onFault(publication, 'passing')
            left++
        }
        // Also with no row: the reads of many links take time too
        if (isLate()) return { next: last, left }
        rest = { _gt: publication }
    }
}

async function isThere(db: Db, id: string) {
    // A count, and no read of the row: large rows that one run reads one after the other fill its memory
    const [found] = await db.aggregate('core/form_submissions', {
        where: { id: { _eq: id } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    return Number(found?.values.count ?? 0) > 0
}

/**
 * The fault that left the row, or null when it is gone. A submission that cannot go must not keep the others past their
 * days, so an error does not stop the run.
 */
async function remove(db: Db, id: string): Promise<Fault | null> {
    try {
        await db.delete('core/form_submissions', id)
        return null
    } catch (error) {
        // Another run, or an admin, can delete it first
        if (!(await isThere(db, id))) return null
        if (PASSING_CODES.has((error as { code?: string }).code ?? '')) return 'passing'
        log.error(JOB, 'delete failed', { submission: id, error: String(error) })
        return 'refused'
    }
}

// A job has full authority: no user is here, and only the days of a publication say which rows go
jobs.define<Round | null>(JOB, async ({ payload, db }) => {
    const { after, round, left } = payload ?? { after: null, round: 0, left: 0 }
    const started = Date.now()
    const end = started + RUN_BUDGET_MS
    const isLastRound = round >= ROUND_WAITS.length
    const faulty = new Set<string>()
    const run = await prune(
        db,
        started,
        after,
        () => Date.now() >= end,
        (publication, fault) => {
            // A passing fault has all its rounds before the administrators hear of it
            if (fault === 'refused' || isLastRound) faulty.add(publication)
        }
    )
    for (const publication of faulty) await reportRetentionFault(db, publication)
    const total = left + run.left
    // The two keys differ: a round that waits must not swallow the next run of another round
    if (run.next !== null) {
        const more = { after: run.next, round, left: total }
        await jobs.enqueue(JOB, more, { key: `${JOB}.next` })
        return
    }
    await clearRetentionFaults(db, started)
    if (total > 0 && !isLastRound) {
        const again = { after: null, round: round + 1, left: 0 }
        await jobs.enqueue(JOB, again, { delay: ROUND_WAITS[round], key: `${JOB}.round` })
    } else if (total > 0) {
        log.error(JOB, 'rows were not deleted', { count: total })
    }
})

cron.schedule(JOB, '30 3 * * *', JOB)
