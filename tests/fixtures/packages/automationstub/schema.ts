import {
    and,
    bool,
    collection,
    defineSchema,
    eq,
    inList,
    or,
    type RowProxy,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const gizmoFields = {
    title: text({ required: true }),
    // Only the owner reads it, also when the gizmo is shared
    private_note: text(),
    owner: relation('users', { required: true, onDelete: 'cascade' }),
    // A new gizmo is an event of this user too
    watcher: relation('users', { onDelete: 'setNull' }),
    shared: bool({ default: false }),
    // The classifier chooses it
    label: text(),
    // Another gizmo: a rule picks it by its title
    twin: relation('gizmos', { onDelete: 'setNull' }),
}

type Gizmo = RowProxy<typeof gizmoFields>

const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])
const isMine = (row: Gizmo) => eq(row.owner, user.id)
const mayWrite = (row: Gizmo) => and(notGuest(), isMine(row))

export default defineSchema({
    gizmos: collection({
        fields: gizmoFields,
        indexes: [{ fields: ['owner'] }, { fields: ['watcher'] }, { fields: ['twin'] }],
        // The picker of a rule searches the titles on the server
        search: { fields: ['title'] },
        rules: {
            read: row =>
                and(notGuest(), or(isMine(row), eq(row.watcher, user.id), eq(row.shared, true))),
            create: mayWrite,
            update: mayWrite,
            delete: mayWrite,
        },
        fieldRules: {
            private_note: { read: isMine, write: isMine },
            // The read rule of the note uses it
            owner: { write: isMine },
        },
    }),
})
