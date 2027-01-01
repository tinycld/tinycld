import { hooks, reject, type Tx } from 'ferrobase:server'
import {
    CLASSIFIER_APP_MAX,
    CLASSIFIER_ASSIGN_WHEN_MAX,
    CLASSIFIER_LABELS_MAX,
    CLASSIFIER_NAME_MAX,
} from '@tinycld/core/shared/internal/lib/classifier-limits'

interface Option {
    id: string
    app: string
    name: string
    label: string
    assign_when: string
    user?: string | null
}

// A text field of the schema has no maximum
const TEXTS = [
    { field: 'app', max: CLASSIFIER_APP_MAX, text: 'The name of an app' },
    { field: 'name', max: CLASSIFIER_NAME_MAX, text: 'A name' },
    { field: 'assign_when', max: CLASSIFIER_ASSIGN_WHEN_MAX, text: 'A condition' },
] as const

/** Refuses a text above its limit. With `old`, only a text that changed. */
function refuseTooLong(record: Option, old?: Option) {
    for (const { field, max, text } of TEXTS) {
        if (record[field].length > max && record[field] !== old?.[field]) {
            throw reject(`${field}_too_long`, `${text} has at most ${max} characters.`, { field })
        }
    }
}

const scopeOf = ({ user }: Option) => user || 'organization'

// The unique indexes give `conflict`, which no form can show at a field. The write of the database is one at a time,
// so no other write comes between this check and the save. The rules run first: a user learns only about own rows,
// or about rows that each user reads.
async function refuseDuplicate(db: Tx, record: Option) {
    const same = await db.find('core/classifier_labels', {
        where: {
            _and: [
                { app: { _eq: record.app } },
                { scope: { _eq: scopeOf(record) } },
                { _or: [{ label: { _eq: record.label } }, { name: { _eq: record.name } }] },
                { id: { _neq: record.id } },
            ],
        },
        fields: ['id'],
        limit: 1,
    })
    if (same.length > 0) {
        throw reject('duplicate_label', 'This label or name is already in the list.', {
            field: 'name',
        })
    }
}

/** For a row that comes into a list. The list has its other rows, also those of the same write. */
async function refuseTooMany(db: Tx, record: Option) {
    const [found] = await db.aggregate('core/classifier_labels', {
        where: { app: { _eq: record.app }, scope: { _eq: scopeOf(record) } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(found?.values.count ?? 0) >= CLASSIFIER_LABELS_MAX) {
        throw reject('too_many_labels', `Use at most ${CLASSIFIER_LABELS_MAX} labels.`, {
            field: 'name',
        })
    }
}

hooks.before('core/classifier_labels', 'create', async ({ record, db }) => {
    refuseTooLong(record)
    record.scope = scopeOf(record)
    await refuseDuplicate(db, record)
    await refuseTooMany(db, record)
})

// The rules let a manager write both kinds, and they cannot compare the old row with the new one
hooks.before('core/classifier_labels', 'update', async ({ record, old, db }) => {
    if ((record.user || null) !== (old.user || null)) {
        throw reject(
            'classifier_label_scope_fixed',
            'A row stays with a user or with the organization.',
            { field: 'user' }
        )
    }
    refuseTooLong(record, old)
    record.scope = scopeOf(record)
    await refuseDuplicate(db, record)
    if (record.app !== old.app) await refuseTooMany(db, record)
})
