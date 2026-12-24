// Tells the administrators that old submissions of a form stay: one notice for a form while the fault lasts. It has no
// data of a visitor.
import { type Db, kv } from 'ferrobase:server'
import { oldOf } from '@tinycld/core/server/internal/forms/web/old-submissions'
import { notifyAdministrators } from '@tinycld/core/server/internal/notify'

/** `kv` has this for each publication whose fault the administrators know. */
const TOLD = 'forms.retention.told:'
const PAGE = 100
/** The title of a notification has a limit, and the name of a form has none. */
const NAME_CHARACTERS = 100

export async function reportRetentionFault(db: Db, publicationId: string) {
    const publication = await db.get('core/form_publications', publicationId)
    if (publication === null) return
    const form = await db.get('core/forms', publication.form)
    if (form === null) return
    const name = Array.from(form.name).slice(0, NAME_CHARACTERS).join('')
    // In one transaction: the mark is there exactly when the notice is on its way
    await db.transaction(async () => {
        const since = Date.now()
        if (!(await kv.set(TOLD + publicationId, since, { ifAbsent: true }))) return
        await notifyAdministrators(
            {
                type: 'core.web_form.retention_failed',
                title: `Old submissions of "${name}" were not deleted`,
                body: 'Some are older than the days that the public link keeps them. The server tries again each night.',
                path: `/a/settings/forms/${form.id}`,
                record: { collection: 'core/forms', id: form.id },
            },
            // A new fault of the same form is a new notice
            { key: `retention:${publicationId}:${since}` }
        )
    })
}

/** Forgets each fault that ended: its publication has no old submission now. A later one then gets a new notice. */
export async function clearRetentionFaults(db: Db, now: number) {
    let after: string | undefined
    for (;;) {
        const marks = await kv.list({ prefix: TOLD, after, limit: PAGE })
        for (const { key } of marks) {
            if (await hasEnded(db, key.slice(TOLD.length), now)) await kv.delete(key)
        }
        if (marks.length < PAGE) return
        after = marks[marks.length - 1].key
    }
}

async function hasEnded(db: Db, publicationId: string, now: number) {
    const publication = await db.get('core/form_publications', publicationId)
    if (publication === null) return true
    try {
        const [old] = await db.aggregate('core/form_submissions', {
            where: oldOf(publication.id, publication.retention_days, now),
            measures: [{ fn: 'count', as: 'count' }],
        })
        return Number(old?.values.count ?? 0) === 0
    } catch {
        // The fault can be this read. The run itself has the line in the log
        return false
    }
}
