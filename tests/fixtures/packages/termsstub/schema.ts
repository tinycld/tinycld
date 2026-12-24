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
    // For the trigger and the action. No page shows them
    feedings: collection({
        fields: {
            food: text({ required: true }),
            owner: relation('users', { required: true, onDelete: 'cascade' }),
        },
        indexes: [{ fields: ['owner'] }],
        rules: {
            read: row => and(notGuest(), eq(row.owner, user.id)),
            create: row => and(notGuest(), eq(row.owner, user.id)),
            update: row => and(notGuest(), eq(row.owner, user.id)),
            delete: row => and(notGuest(), eq(row.owner, user.id)),
        },
    }),
})
