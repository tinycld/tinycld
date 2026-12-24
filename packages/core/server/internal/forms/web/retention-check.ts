// Tells the administrators that old submissions of a form stay: one notice for a form while the fault lasts. It has no
// data of a visitor.
//
// It looks at the rows some hours after the night job, and not at the errors of its runs: a run that the server ends says
// nothing. It is a job of its own, so a notice that fails is in the log, is tried again, and never stops a delete.
import { type Db, jobs, kv } from 'ferrobase:server'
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

interface Check {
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

jobs.define<Check>(JOB, async ({ payload, db }) => {
    const { publication, at, days } = payload
    const found = await db.get('core/form_publications', publication)
    if (found === null) return
    const cutoff = cutoffOf(Math.max(days, found.retention_days), at)
    const [old] = await db.aggregate('core/form_submissions', {
        where: { publication: { _eq: publication }, created: { _lt: cutoff } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(old?.values.count ?? 0) === 0) await kv.delete(TOLD + publication)
    else await report(db, publication, found.form)
})

async function report(db: Db, publication: string, formId: string) {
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
                title: `Old submissions of "${name}" were not deleted`,
                body: 'Some are older than the days that the public link keeps them. The server tries again each night.',
                path: `/a/settings/forms/${form.id}`,
                record: { collection: 'core/forms', id: form.id },
            },
            // A new fault of the same form is a new notice
            { key: `retention:${publication}:${since}` }
        )
    })
}
