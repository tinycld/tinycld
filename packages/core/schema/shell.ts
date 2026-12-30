import {
    and,
    collection,
    eq,
    json,
    ne,
    type RowProxy,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'
import { NAME_BYTES, PREFERENCE_BYTES, SETTING_BYTES } from './limits'
import { isOwnerOrAdmin, notGuest } from './roles'

// `name` was `key` in the old schema: Ferrobase refuses a SQLite keyword as the name of a field.
const names = {
    app: text({ required: true, maxBytes: NAME_BYTES }),
    name: text({ required: true, maxBytes: NAME_BYTES }),
}

// `required` refuses only null, not an empty text.
const hasNames = (row: Pick<RowProxy<typeof names>, 'app' | 'name'>) =>
    and(ne(row.app, ''), ne(row.name, ''))

export const shell = {
    settings: collection({
        fields: { ...names, value: json({ maxBytes: SETTING_BYTES }) },
        indexes: [{ fields: ['app', 'name'], unique: true }],
        // No client deletes a setting.
        rules: {
            read: notGuest,
            create: row => and(isOwnerOrAdmin(), hasNames(row)),
            update: row => and(isOwnerOrAdmin(), hasNames(row)),
        },
    }),
    user_preferences: collection({
        fields: {
            ...names,
            user: relation('users', { required: true, onDelete: 'cascade' }),
            value: json({ maxBytes: PREFERENCE_BYTES }),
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
