import {
    and,
    collection,
    date,
    defineSchema,
    eq,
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
        },
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.owner, user.id)),
            update: row => and(notGuest(), eq(row.owner, user.id)),
            delete: row => and(notGuest(), eq(row.owner, user.id)),
        },
    }),
    // Each member can answer, resolve and reopen. The server code keeps the text for its author.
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
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.author, user.id)),
            update: notGuest,
            delete: row => and(notGuest(), eq(row.author, user.id)),
        },
    }),
})
