import {
    and,
    collection,
    eq,
    inList,
    json,
    ne,
    or,
    type RowProxy,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

// `name` was `key` in the old schema: Ferrobase refuses a SQLite keyword as the name of a field.
const names = { app: text({ required: true }), name: text({ required: true }) }

// `required` refuses only null, not an empty text.
const hasNames = (row: Pick<RowProxy<typeof names>, 'app' | 'name'>) =>
    and(ne(row.app, ''), ne(row.name, ''))

// A guest is a visitor of a share link, who must not see the settings of the organization.
const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

// Only they write the settings of the organization. A value that a member saves goes in `user_preferences`.
const isOwnerOrAdmin = () => inList(user.role, ['owner', 'admin'])

// The seed, which no rule limits, writes this row. Another anchor would give the next seed other dates.
// The name is `SEED_ANCHOR` of lib/seed/seed-anchor: a schema can import only files of its own package.
const notSeedAnchor = (row: Pick<RowProxy<typeof names>, 'app' | 'name'>) =>
    or(ne(row.app, 'core'), ne(row.name, 'seed.anchor'))

export const shell = {
    settings: collection({
        fields: { ...names, value: json() },
        indexes: [{ fields: ['app', 'name'], unique: true }],
        // No client deletes a setting.
        rules: {
            read: notGuest,
            create: row => and(isOwnerOrAdmin(), hasNames(row), notSeedAnchor(row)),
            update: row => and(isOwnerOrAdmin(), hasNames(row), notSeedAnchor(row)),
        },
    }),
    user_preferences: collection({
        fields: {
            ...names,
            user: relation('users', { required: true, onDelete: 'cascade' }),
            value: json(),
        },
        indexes: [{ fields: ['user', 'app', 'name'], unique: true }],
        rules: {
            read: row => eq(row.user, user.id),
            create: row => and(eq(row.user, user.id), hasNames(row)),
            update: row => and(eq(row.user, user.id), hasNames(row)),
            delete: row => eq(row.user, user.id),
        },
    }),
}
