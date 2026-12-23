import { collection, date, eq, int, or, relation, text, user } from '@ferrobase/client/schema'
import { isOwnerOrAdmin } from './roles'

export const storage = {
    // The `beforeCommit` hooks of the features write here. So it is not in the audit log and core gives it no
    // `beforeCommit` hook: a write to a collection whose `beforeCommit` hook had its turn fails the full write.
    storage_usage: collection({
        fields: {
            // `<package>:` is the total of a package, `<package>:<user id>` is one user. A unique index on
            // `package` and `user` would permit two totals, because SQLite takes two nulls as different.
            entry: text({ required: true, unique: true }),
            package: text({ required: true }),
            // Null in a total. A total counts all bytes of its package, also those with an owner.
            user: relation('users', { onDelete: 'cascade' }),
            bytes: int({ required: true, default: 0 }),
            // When a recount last corrected the row: it tells a correction from a new use
            recounted: date(),
        },
        indexes: [{ fields: ['user'] }],
        // Only server code writes a counter
        rules: { read: row => or(isOwnerOrAdmin(), eq(row.user, user.id)) },
    }),
}
