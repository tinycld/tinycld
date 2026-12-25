import {
    and,
    collection,
    date,
    defineSchema,
    eq,
    file,
    inList,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

export default defineSchema({
    // Work of a person that goes to a new owner. The access of the package decides who writes it
    notes: collection({
        fields: {
            title: text({ required: true }),
            owner: relation('users', { onDelete: 'setNull', offboard: 'reassign' }),
            /** Markdown, of the editor */
            body: text(),
            /** The picture of the body. The server removes a file that no record has */
            image: file({ types: ['image/*'], maxBytes: 1_000_000 }),
        },
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.owner, user.id)),
            update: row => and(notGuest(), eq(row.owner, user.id)),
            delete: row => and(notGuest(), eq(row.owner, user.id)),
        },
    }),
    // Each member can answer, resolve and reopen. `bindComments` refuses each other change, and keeps the text for its author.
    comments: collection({
        fields: {
            note: relation('notes', { required: true, onDelete: 'cascade' }),
            /** The part of the note, such as `title`. A part that is gone leaves an orphan. */
            place: text({ required: true }),
            parent_id: relation('comments', { onDelete: 'cascade' }),
            body: text({ required: true }),
            resolved_at: date(),
            author: relation('users', { onDelete: 'setNull' }),
            author_name: text(),
            created_at: date({ required: true }),
        },
        // The first one is for the read of the drawer and for the count of `bindComments`. Without the second one, the
        // delete of a note reads all comments again for each comment of the note
        indexes: [{ fields: ['note', 'id'] }, { fields: ['parent_id'] }],
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.author, user.id)),
            update: notGuest,
            delete: row => and(notGuest(), eq(row.author, user.id)),
        },
    }),
})
