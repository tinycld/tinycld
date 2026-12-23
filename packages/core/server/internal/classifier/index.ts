import { hooks, reject, type Tx } from 'ferrobase:server'

interface Option {
    id: string
    app: string
    name: string
    label: string
    user?: string | null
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

hooks.before('core/classifier_labels', 'create', async ({ record, db }) => {
    record.scope = scopeOf(record)
    await refuseDuplicate(db, record)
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
    record.scope = scopeOf(record)
    await refuseDuplicate(db, record)
})
