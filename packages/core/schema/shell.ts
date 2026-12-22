import { collection, eq, inList, json, relation, text, user } from '@ferrobase/client/schema'

// A guest is a visitor of a share link, who must not see the settings of the organization.
const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])

// `name` was `key` in the old schema: Ferrobase refuses a SQLite keyword as the name of a field.
export const shell = {
    settings: collection({
        fields: {
            app: text({ required: true }),
            name: text({ required: true }),
            value: json(),
        },
        indexes: [{ fields: ['app', 'name'], unique: true }],
        // No client deletes a setting.
        rules: { read: notGuest, create: notGuest, update: notGuest },
    }),
    user_preferences: collection({
        fields: {
            user: relation('users', { required: true, onDelete: 'cascade' }),
            app: text({ required: true }),
            name: text({ required: true }),
            value: json(),
        },
        indexes: [{ fields: ['user', 'app', 'name'], unique: true }],
        rules: {
            read: row => eq(row.user, user.id),
            create: row => eq(row.user, user.id),
            update: row => eq(row.user, user.id),
            delete: row => eq(row.user, user.id),
        },
    }),
}
