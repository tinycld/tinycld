import {
    and,
    bool,
    collection,
    date,
    eq,
    type FieldRef,
    json,
    lt,
    ne,
    type RowProxy,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const notificationFields = {
    user: relation('users', { required: true, onDelete: 'cascade' }),
    type: text({ required: true }),
    package: text({ required: true }),
    title: text({ required: true }),
    body: text(),
    path: text(),
    record_collection: text(),
    record_id: text(),
    details: json(),
    is_read: bool({ required: true }),
    is_dismissed: bool({ required: true }),
    created_at: date({ required: true }),
}

const isOwn = (row: RowProxy<typeof notificationFields>) => eq(row.user, user.id)

// `required` refuses only null, not an empty text.
const maySave = (row: RowProxy<typeof notificationFields>) =>
    and(isOwn(row), ne(row.type, ''), ne(row.package, ''), ne(row.title, ''))

/**
 * The server makes an id that starts with 7 from a key that others can know (`notificationId`). A client must not take
 * that id before the server. An id of `newId()` starts with the time, and gets a 7 only after the year 9,000.
 */
const hasIdOfClient = (row: { readonly id: FieldRef<'ordered', string> }) => lt(row.id, '7')

export const notify = {
    notifications: collection({
        fields: notificationFields,
        indexes: [
            { fields: ['user', 'is_dismissed', 'created_at'] },
            { fields: ['record_collection', 'record_id'] },
        ],
        rules: {
            read: isOwn,
            create: row => and(maySave(row), hasIdOfClient(row)),
            update: maySave,
            delete: isOwn,
        },
    }),
    // Only server code reads and writes a mention: a client must not learn who else a comment names
    comment_mentions: collection({
        fields: {
            comment_collection: text({ required: true }),
            comment_id: text({ required: true }),
            target_collection: text({ required: true }),
            target_id: text({ required: true }),
            mentioned_user: relation('users', { required: true, onDelete: 'cascade' }),
            created_at: date({ required: true }),
        },
        indexes: [{ fields: ['comment_collection', 'comment_id', 'mentioned_user'], unique: true }],
    }),
}
