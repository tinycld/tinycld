import {
    and,
    collection,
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
})
