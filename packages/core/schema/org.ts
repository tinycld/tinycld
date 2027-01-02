import {
    and,
    collection,
    date,
    enumOf,
    eq,
    exists,
    isNull,
    json,
    ne,
    or,
    type RowProxy,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'
import { isOwnerOrAdmin, notGuest } from './roles'

const labelFields = {
    name: text({ required: true }),
    color: text({ required: true }),
    // Repeats what a null `user` says: `exists` cannot compare with null, and `label_assignments` must know a shared label
    scope: enumOf(['shared', 'personal'], { required: true }),
    user: relation('users', { onDelete: 'cascade' }),
}

// A change of a shared label reaches the items of each user, so only a manager writes one
const mayWriteLabel = (row: RowProxy<typeof labelFields>) =>
    or(
        and(isOwnerOrAdmin(), eq(row.scope, 'shared'), isNull(row.user)),
        and(notGuest(), eq(row.scope, 'personal'), eq(row.user, user.id))
    )

// `required` refuses only null, not an empty text.
const maySaveLabel = (row: RowProxy<typeof labelFields>) =>
    and(mayWriteLabel(row), ne(row.name, ''), ne(row.color, ''))

const labels = collection({
    fields: labelFields,
    indexes: [{ fields: ['user'] }],
    rules: {
        read: row => and(notGuest(), or(eq(row.scope, 'shared'), eq(row.user, user.id))),
        create: maySaveLabel,
        update: maySaveLabel,
        delete: mayWriteLabel,
    },
})

const assignmentFields = {
    label: relation('labels', { required: true, onDelete: 'cascade' }),
    user: relation('users', { required: true, onDelete: 'cascade' }),
    collection: text({ required: true }),
    record_id: text({ required: true }),
}

// The id of the personal label of another user is not a secret, so its use needs a check
const maySaveAssignment = (row: RowProxy<typeof assignmentFields>) =>
    and(
        notGuest(),
        eq(row.user, user.id),
        or(
            exists(labels, label => and(eq(label.id, row.label), eq(label.scope, 'shared'))),
            exists(labels, label => and(eq(label.id, row.label), eq(label.user, user.id)))
        ),
        ne(row.collection, ''),
        ne(row.record_id, '')
    )

const packageFields = {
    user: relation('users', { required: true, onDelete: 'cascade' }),
    pkg: text({ required: true }),
    access: enumOf(['full', 'readonly', 'none'], { required: true }),
}

const maySaveAccess = (row: RowProxy<typeof packageFields>) =>
    and(isOwnerOrAdmin(), ne(row.pkg, ''))

export const org = {
    labels,
    label_assignments: collection({
        fields: assignmentFields,
        indexes: [
            { fields: ['label', 'user', 'collection', 'record_id'], unique: true },
            { fields: ['user', 'collection', 'record_id'] },
            // For the delete of a record: `bindLabels` takes the rows of all users
            { fields: ['collection', 'record_id'] },
        ],
        rules: {
            read: row => eq(row.user, user.id),
            create: maySaveAssignment,
            update: maySaveAssignment,
            delete: row => eq(row.user, user.id),
        },
    }),
    org_pkg_access: collection({
        fields: packageFields,
        indexes: [{ fields: ['user', 'pkg'], unique: true }],
        rules: {
            read: row => or(eq(row.user, user.id), isOwnerOrAdmin()),
            create: maySaveAccess,
            update: maySaveAccess,
            delete: isOwnerOrAdmin,
        },
    }),
    // Only server code writes an entry
    audit_logs: collection({
        fields: {
            actor: relation('users', { onDelete: 'setNull' }),
            // A copy: an old entry must name the person after the row of the user is gone
            actor_name: text(),
            // `api_token`, `impersonation` or `package`, when the person did not make the change in their own session, and
            // `rule` for a write of a rule action. An entry from before this field has null too.
            via: text(),
            // Not an enum: a package adds verbs of its own, and core does not know them
            verb: text({ required: true }),
            resource_type: text({ required: true }),
            resource_id: text({ required: true }),
            resource_label: text(),
            changes: json(),
            snapshot: json(),
            metadata: json(),
            // Refuses the second entry of one event, because an `after` hook can run again. Null in an entry of a change:
            // that entry is in the transaction of the change.
            event_key: text({ unique: true }),
            created: date({ required: true }),
        },
        indexes: [
            { fields: ['actor'] },
            { fields: ['created'] },
            { fields: ['verb', 'created'] },
            { fields: ['resource_type', 'created'] },
            { fields: ['resource_type', 'resource_id'] },
        ],
        search: { fields: ['resource_label', 'resource_type', 'verb'], analyzer: 'trigram' },
        rules: { read: isOwnerOrAdmin },
    }),
    // Only server code reads and writes a lead: it has the address of a person outside the organization
    demo_leads: collection({
        fields: {
            email: text({ required: true }),
            reason: text(),
            source: enumOf(['intro_modal', 'banner_link'], { required: true }),
            user_agent: text(),
            ip: text(),
            created: date({ required: true }),
        },
        indexes: [{ fields: ['created'] }],
    }),
}
