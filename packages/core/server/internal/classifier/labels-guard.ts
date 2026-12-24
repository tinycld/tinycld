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
function refuseTooLong({ app, name, assign_when }: Option) {
    if (app.length > CLASSIFIER_APP_MAX) {
        throw reject(
            'app_too_long',
            `The name of an app has at most ${CLASSIFIER_APP_MAX} characters.`,
            { field: 'app' }
        )
    }
    if (name.length > CLASSIFIER_NAME_MAX) {
        throw reject('name_too_long', `A name has at most ${CLASSIFIER_NAME_MAX} characters.`, {
            field: 'name',
        })
    }
    if (assign_when.length > CLASSIFIER_ASSIGN_WHEN_MAX) {
        throw reject(
            'assign_when_too_long',
            `A condition has at most ${CLASSIFIER_ASSIGN_WHEN_MAX} characters.`,
            { field: 'assign_when' }
        )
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
    refuseTooLong(record)
    record.scope = scopeOf(record)
    await refuseDuplicate(db, record)
    if (record.app !== old.app) await refuseTooMany(db, record)
})
