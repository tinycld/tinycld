import {
    and,
    collection,
    defineSchema,
    enumOf,
    eq,
    inList,
    or,
    relation,
    text,
    user,
    yjs,
} from '@ferrobase/client/schema'

const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

export default defineSchema({
    pages: collection({
        fields: {
            title: text({ required: true }),
            owner: relation('users', { required: true, onDelete: 'cascade' }),
            /** What the members who are not the owner can do */
            access: enumOf(['edit', 'read', 'none'], { required: true }),
            // No client can write `locked`, so a write of it is how a spec gets a refusal of the server
            body: yjs({
                protectedKeys: ['locked'],
                text: { field: 'body_text', from: 'xmlFragment:prosemirror' },
            }),
            body_text: text({ derived: true }),
        },
        // Who can write the body can also write the row, so the fields that decide this are of the owner alone
        fieldRules: {
            owner: { write: row => eq(row.owner, user.id) },
            access: { write: row => eq(row.owner, user.id) },
        },
        rules: {
            read: row =>
                and(notGuest(), or(eq(row.owner, user.id), inList(row.access, ['edit', 'read']))),
            create: row => and(notGuest(), eq(row.owner, user.id)),
            update: row => and(notGuest(), or(eq(row.owner, user.id), eq(row.access, 'edit'))),
            delete: row => eq(row.owner, user.id),
        },
    }),
})
