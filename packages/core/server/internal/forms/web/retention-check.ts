// Tells the administrators that old submissions of a form stay, or cannot be counted: one notice for a form while the
// fault lasts. It has no data of a visitor.
//
// It looks at the rows some hours after the night job, and not at the errors of its runs: a run that the server ends says
// nothing. It is a job of its own, so a notice that fails is in the log, is tried again, and never stops a delete.
import { type Db, jobs, kv, log } from 'ferrobase:server'
import { cutoffOf } from '@tinycld/core/server/internal/forms/web/old-submissions'
import { notifyAdministrators } from '@tinycld/core/server/internal/notify'

const JOB = 'forms.retention.check'
const HOUR = 60 * 60 * 1000
/** The rounds of the deletes end in 81 minutes, and the tries of a run take some minutes more. */
const WAIT_MS = 3 * HOUR
/** `kv` has this for each publication whose fault the administrators know. */
const TOLD = 'forms.retention.told:'
/** Each night with the fault starts it again, so the mark of a publication that is gone does not stay. */
const TOLD_LIFE_MS = 7 * 24 * HOUR
/** The title of a notification has a limit, and the name of a form has none. */
const NAME_CHARACTERS = 100
const TRIES = 5

interface Fault {
    title: (name: string) => string
    body: string
}

// "Not yet": a delete of very many rows can still run at this time
const STILL_THERE: Fault = {
    title: name => `Old submissions of "${name}" are not deleted yet`,
    body: 'Some are older than the days that the public link keeps them. The server tries again each night.',
}
const NOT_COUNTED: Fault = {
    title: name => `Old submissions of "${name}" could not be checked`,
    body: 'The server could not read the submissions of this form. It tries again each night.',
}

export interface Check {
    publication: string
    /** The rows that were old then must be gone. A row that is old since then has its turn in the next night. */
    at: number
    /** The days at that time: nobody tried the rows that only shorter days made old. */
    days: number
}

export async function planRetentionCheck(db: Db, publication: string) {
    const found = await db.get('core/form_publications', publication)
    if (found === null) return
    const check: Check = { publication, at: Date.now(), days: found.retention_days }
    await jobs.enqueue(JOB, check, { delay: WAIT_MS, key: publication })
}

async function countBefore(db: Db, publication: string, cutoff: number) {
    const [old] = await db.aggregate('core/form_submissions', {
        where: { publication: { _eq: publication }, created: { _lt: cutoff } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    return Number(old?.values.count ?? 0)
}

/** A read can fail one time, so only the last try tells the administrators about it. */
export async function lookAtRows(db: Db, { publication, at, days }: Check, isLastTry: boolean) {
    const found = await db.get('core/form_publications', publication)
    if (found === null) return
    let old: number
    try {
        const cutoff = cutoffOf(Math.max(days, found.retention_days), at)
        old = await countBefore(db, publication, cutoff)
    } catch (error) {
        if (!isLastTry) throw error
        log.error(JOB, 'old submissions were not counted', { publication, error: String(error) })
        await report(db, publication, found.form, NOT_COUNTED)
        return
    }
    if (old === 0) await kv.delete(TOLD + publication)
    else await report(db, publication, found.form, STILL_THERE)
}

jobs.define<Check>(JOB, ({ payload, job, db }) => lookAtRows(db, payload, job.attempt >= TRIES), {
    attempts: TRIES,
})

async function report(db: Db, publication: string, formId: string, fault: Fault) {
    const form = await db.get('core/forms', formId)
    if (form === null) return
    const name = Array.from(form.name).slice(0, NAME_CHARACTERS).join('')
    // In one transaction: the mark is there exactly when the notice is on its way
    await db.transaction(async () => {
        const known = await kv.get<number>(TOLD + publication)
        const since = known ?? Date.now()
        await kv.set(TOLD + publication, since, { ttl: TOLD_LIFE_MS })
        if (known !== null) return
        await notifyAdministrators(
            {
                type: 'core.web_form.retention_failed',
                title: fault.title(name),
                body: fault.body,
                path: `/a/settings/forms/${form.id}`,
                record: { collection: 'core/forms', id: form.id },
            },
            // A new fault of the same form is a new notice
            { key: `retention:${publication}:${since}` }
        )
    })
}
