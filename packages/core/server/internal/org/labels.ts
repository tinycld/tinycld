import { type AggregateDb, hooks, reject } from 'ferrobase:server'
import {
    ASSIGNMENT_COLLECTION_MAX,
    ASSIGNMENT_RECORD_MAX,
    ASSIGNMENTS_PER_RECORD_MAX,
    LABEL_COLOR_MAX,
    LABEL_NAME_MAX,
} from '@tinycld/core/shared/internal/lib/label-limits'

/** Refuses a text above its limit. With `old`, only a text that changed. */
function refuseTooLong<Field extends string>(
    limits: Readonly<Record<Field, { max: number; text: string }>>,
    record: Readonly<Record<NoInfer<Field>, string>>,
    old?: Readonly<Record<NoInfer<Field>, string>>
) {
    for (const field of Object.keys(limits) as Field[]) {
        const { max, text } = limits[field]
        if (record[field].length > max && record[field] !== old?.[field]) {
            throw reject('too_long', `${text} has at most ${max} characters.`, { field })
        }
    }
}

const LABEL = {
    name: { max: LABEL_NAME_MAX, text: 'A name' },
    color: { max: LABEL_COLOR_MAX, text: 'A color' },
}
const ASSIGNMENT = {
    collection: { max: ASSIGNMENT_COLLECTION_MAX, text: 'The address of a collection' },
    record_id: { max: ASSIGNMENT_RECORD_MAX, text: 'The id of a record' },
}

hooks.before('core/labels', 'create', ({ record }) => refuseTooLong(LABEL, record))

hooks.before('core/labels', 'update', ({ record, old }) => {
    // The rules let a manager write both kinds, and they cannot compare the old row with the new one. A shared label that
    // becomes personal would go away from the items of all other users.
    if (record.scope !== old.scope || record.user !== old.user) {
        throw reject('label_scope_fixed', 'A label stays shared or personal.', { field: 'scope' })
    }
    refuseTooLong(LABEL, record, old)
})

/** `bindLabels` deletes all assignments of a record in one write, so their number has a limit. */
async function refuseTooMany(
    db: AggregateDb,
    { user, collection, record_id }: { user: string; collection: string; record_id: string }
) {
    const [all] = await db.aggregate('core/label_assignments', {
        where: {
            user: { _eq: user },
            collection: { _eq: collection },
            record_id: { _eq: record_id },
        },
        measures: [{ fn: 'count', as: 'labels' }],
    })
    if (Number(all?.values.labels ?? 0) < ASSIGNMENTS_PER_RECORD_MAX) return
    const message = `A record has at most ${ASSIGNMENTS_PER_RECORD_MAX} of your labels.`
    throw reject('too_many_labels', message)
}

hooks.before('core/label_assignments', 'create', async ({ record, db }) => {
    refuseTooLong(ASSIGNMENT, record)
    await refuseTooMany(db, record)
})

hooks.before('core/label_assignments', 'update', async ({ record, old, db }) => {
    refuseTooLong(ASSIGNMENT, record, old)
    const isSamePlace =
        record.user === old.user &&
        record.collection === old.collection &&
        record.record_id === old.record_id
    if (!isSamePlace) await refuseTooMany(db, record)
})
