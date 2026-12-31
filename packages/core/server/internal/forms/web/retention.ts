// Deletes the submissions of a web form that are older than the days of its publication. Their files go with them.
//
// Visitors choose the number and the size of the submissions, so each publication has a job of its own: a form whose
// rows are many, slow or impossible to delete does not stop another form. A submission can have up to 1 MiB, and a run of
// a job has 16 MiB. So the job reads ids only, and deletes one row at a time.
import { cron, type Db, jobs, kv, log } from 'ferrobase:server'
import {
    cutoffOf,
    type Old,
    oldRowsOf,
} from '@tinycld/core/server/internal/forms/web/old-submissions'
import { planRetentionCheck } from '@tinycld/core/server/internal/forms/web/retention-check'
import { idPagesOf } from '@tinycld/core/server/internal/ids'

const NIGHT_JOB = 'forms.retention'
const JOB = 'forms.retention.link'
// Half of the time that one run of a job has
const RUN_BUDGET_MS = 5_000
const TRIES = 5
// The publications that one run of the night job starts: so few that it ends long before its time does
const NIGHT_PAGE = 10
const DAY_MS = 24 * 60 * 60 * 1000
// The write did not happen, and it can pass later: the codes that the client of Ferrobase sends again
const PASSING_CODES = new Set(['storage', 'hook_timeout', 'server_busy'])
// A busy server is often busy for more than one try, so the rows that it left get rounds with a growing wait
const ROUND_WAITS = [1, 5, 15, 60].map(minutes => minutes * 60 * 1000)

/** A round goes over the old rows of one publication once. It takes more than one run when they are many. */
interface Round {
    publication: string
    /** The last row that a run looked at, so that a row that cannot go is not tried again in the same round. */
    after: Old | null
    round: number
    /** The rows that a passing error left in the earlier runs of this round. */
    left: number
}

/** The rows of the publication from before this time are old. None are when the publication is gone. */
async function cutoffNow(db: Db, publication: string, now: number) {
    const found = await db.get('core/form_publications', publication)
    return found === null ? Number.MIN_SAFE_INTEGER : cutoffOf(found.retention_days, now)
}

async function* oldAfter(db: Db, publication: string, after: Old | null, now: number) {
    const from = after?.created ?? Number.MIN_SAFE_INTEGER
    const cutoff = await cutoffNow(db, publication, now)
    for await (const row of oldRowsOf(db, publication, from, cutoff)) {
        const isBefore = after !== null && row.created === after.created && row.id <= after.id
        if (!isBefore) yield row
    }
}

/**
 * Deletes the submissions of a publication that are old at `now` and after `after`, with one try for each. `next` is the
 * last row when `isLate` stopped it, or null at the end. It tries one row at least, so each run goes on. `left` counts
 * the rows that a passing error left.
 */
export async function prune(
    db: Db,
    publication: string,
    after: Old | null,
    now: number,
    isLate: () => boolean
) {
    let left = 0
    for await (const row of oldAfter(db, publication, after, now)) {
        // An admin can make the days longer at any time, and a row that is not old any more must stay. The rows after it
        // are younger
        if (row.created >= (await cutoffNow(db, publication, now))) break
        if ((await remove(db, row.id)) === 'passing') left++
        if (isLate()) return { next: row, left }
    }
    return { next: null, left }
}

async function isThere(db: Db, id: string) {
    // A count, and no read of the row: large rows that one run reads one after the other fill its memory
    const [found] = await db.aggregate('core/form_submissions', {
        where: { id: { _eq: id } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    return Number(found?.values.count ?? 0) > 0
}

/** A submission that cannot go must not keep the others past their days, so an error does not stop the run. */
async function remove(db: Db, id: string): Promise<'gone' | 'passing' | 'refused'> {
    try {
        // Not in a transaction with no key: a run again would take it for one that the run before it did, and leave the row
        await db.delete('core/form_submissions', id)
        return 'gone'
    } catch (error) {
        // Another run, or an admin, can delete it first
        if (!(await isThere(db, id))) return 'gone'
        if (PASSING_CODES.has((error as { code?: string }).code ?? '')) return 'passing'
        log.error(JOB, 'delete failed', { submission: id, error: String(error) })
        return 'refused'
    }
}

/**
 * The server ended each earlier try of this run, perhaps always at the same row. This leaves the first row, and the next
 * run starts after it. A try deletes the rows before the bad one, so it is the first then, unless a row before it is
 * refused: then each run like this one leaves one row more, until the bad one is the first.
 */
async function skipFirst(db: Db, { publication, after }: Round) {
    for await (const row of oldAfter(db, publication, after, Date.now())) {
        log.warn(JOB, 'a row was left, because the server ended each run', { submission: row.id })
        return { next: row, left: 1 }
    }
    return { next: null, left: 0 }
}

// These jobs have full authority: no user is here, and only the days of a publication say which rows go
jobs.define<Round>(
    JOB,
    async ({ payload, job, db }) => {
        const { publication, after, round } = payload
        const started = Date.now()
        const isLate = () => Date.now() >= started + RUN_BUDGET_MS
        const run =
            job.attempt < TRIES
                ? await prune(db, publication, after, started, isLate)
                : await skipFirst(db, payload)
        const left = payload.left + run.left
        // The two keys differ: a round that waits must not swallow the next run of another round
        if (run.next !== null) {
            const more: Round = { publication, after: run.next, round, left }
            await jobs.enqueue(JOB, more, { key: publication })
        } else if (left > 0 && round < ROUND_WAITS.length) {
            const again: Round = { publication, after: null, round: round + 1, left: 0 }
            await jobs.enqueue(JOB, again, {
                delay: ROUND_WAITS[round],
                key: `${publication}.round`,
            })
        } else if (left > 0) {
            log.error(JOB, 'rows were not deleted', { publication, count: left })
        }
    },
    { attempts: TRIES }
)

/** The publications that the night has not come to yet are after `after`. The first run of a night has no payload. */
interface Night {
    after: string
}

/**
 * Enqueues the next run of the night one time for this run, also over its tries. The key of a job is not enough: it holds
 * only while the job waits, and the next run can be over before this one is tried again.
 */
async function enqueueNext(db: Db, run: string, next: Night) {
    const mark = `forms.retention.next:${run}`
    // In one transaction: the mark is there exactly when the next run is
    await db.transaction(async () => {
        if ((await kv.get(mark)) !== null) return
        // Longer than all tries of a run take
        await kv.set(mark, true, { ttl: DAY_MS })
        await jobs.enqueue(NIGHT_JOB, next, { key: next.after })
    })
}

// One page for each run: a run that the server ends starts at its page again, and not at the first publication. The next
// run is enqueued before the work of the page, so a page that always fails does not end the night
jobs.define<Night | null>(NIGHT_JOB, async ({ payload, job, db }) => {
    const pages = idPagesOf(db, 'core/form_publications', {
        after: payload?.after,
        size: NIGHT_PAGE,
    })
    for await (const ids of pages) {
        await enqueueNext(db, job.id, { after: ids[ids.length - 1] })
        for (const publication of ids) {
            // Here and not in the job of the publication: the look at the rows must not need a job that may never run
            await planRetentionCheck(db, publication)
            const first: Round = { publication, after: null, round: 0, left: 0 }
            await jobs.enqueue(JOB, first, { key: publication })
        }
        return
    }
})

cron.schedule(NIGHT_JOB, '30 3 * * *', NIGHT_JOB)
