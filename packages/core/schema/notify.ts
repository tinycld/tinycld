import {
    bool,
    collection,
    date,
    enumOf,
    eq,
    json,
    or,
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
    /** What became of the push. Null when no push has to go out. See "The state of the push" in CONVERSION.md. */
    push_state: enumOf([
        'waiting',
        'sent',
        'no_device',
        'refused',
        'invalid',
        'no_answer',
        'expired',
        // Not even the notification: the row has no text
        'not_delivered',
    ]),
    /**
     * The ids of the devices that the push did not reach yet, with commas. Null for all devices of the user, and when
     * the push has its end. A text, because an aggregate gives no json field.
     */
    push_devices: text(),
}

const isOwn = (row: RowProxy<typeof notificationFields>) => eq(row.user, user.id)

/** `or()` of nothing is false: only server code writes the field. */
const ofServer = { write: () => or() }

export const notify = {
    notifications: collection({
        fields: notificationFields,
        indexes: [
            { fields: ['user', 'is_dismissed', 'created_at'] },
            // `id` is last for the reads of `idParts` (`bounded-ids.ts`): the withdraw, and the delete of a user
            { fields: ['record_collection', 'record_id', 'id'] },
            { fields: ['user', 'is_read', 'id'] },
        ],
        // All fields but `is_read` and `is_dismissed`. A job reads rows of many users, so a large text of one user would
        // stop the work for the others. A client asks for a row with `core.notifySelf`, which has limits
        fieldRules: {
            user: ofServer,
            type: ofServer,
            package: ofServer,
            title: ofServer,
            body: ofServer,
            path: ofServer,
            record_collection: ofServer,
            record_id: ofServer,
            details: ofServer,
            created_at: ofServer,
            push_state: ofServer,
            push_devices: ofServer,
        },
        rules: { read: isOwn, update: isOwn, delete: isOwn },
    }),
    // Only server code writes a mention. A user reads only the rows that name that user: a client must not learn who else a
    // comment names. A personal rule of the trigger "I'm mentioned in a comment" reads the row so. A row has no text
    comment_mentions: collection({
        fields: {
            comment_collection: text({ required: true }),
            comment_id: text({ required: true }),
            target_collection: text({ required: true }),
            target_id: text({ required: true }),
            mentioned_user: relation('users', { required: true, onDelete: 'cascade' }),
            created_at: date({ required: true }),
        },
        indexes: [
            { fields: ['comment_collection', 'comment_id', 'mentioned_user'], unique: true },
            // The two walks of `withdraw-mentions.ts`, from id to id
            { fields: ['target_collection', 'target_id', 'comment_collection', 'id'] },
            { fields: ['comment_collection', 'id'] },
        ],
        rules: { read: row => eq(row.mentioned_user, user.id) },
    }),
}
