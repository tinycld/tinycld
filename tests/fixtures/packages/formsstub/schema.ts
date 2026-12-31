import {
    and,
    collection,
    defineSchema,
    eq,
    file,
    inList,
    int,
    json,
    or,
    real,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const notGuest = () => inList(user.role, ['owner', 'admin', 'member'])
const forEachButGuests = { read: notGuest, create: notGuest, update: notGuest, delete: notGuest }

// The two columns of each collection with a form host. The relation is not required, because the hook of the host sets
// the default form, and `restrict` keeps a form that a record uses.
const formColumns = () => ({
    form: relation('core/forms', { onDelete: 'restrict' }),
    fields: json<Record<string, unknown>>(),
})

export default defineSchema({
    widgets: collection({
        fields: {
            name: text({ required: true }),
            notes: text(),
            // A day with no time, as `YYYY-MM-DD`
            due: text(),
            // The column of a built-in Person field
            lead: relation('users', { onDelete: 'setNull' }),
            ...formColumns(),
        },
        rules: forEachButGuests,
    }),
    // The columns that `files` of the host names. With no update rule, a row cannot move to another record or field
    widget_files: collection({
        fields: {
            widget: relation('widgets', { required: true, onDelete: 'cascade' }),
            field: text({ required: true }),
            name: text(),
            file: file(),
            size: int(),
            uploaded_by: relation('users', { onDelete: 'setNull' }),
        },
        indexes: [{ fields: ['widget'] }],
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.uploaded_by, user.id)),
            delete: notGuest,
        },
    }),
    orders: collection({
        fields: {
            name: text({ required: true }),
            subtotal: real({ required: true, default: 0 }),
            ...formColumns(),
        },
        // A computed column over rows: `formHostHooks` does not protect it
        fieldRules: { subtotal: { write: () => or() } },
        rules: forEachButGuests,
    }),
    // The files of an order, which has lines too. `order_name` is a copy of the name, which `copyColumns` of the host makes
    order_files: collection({
        fields: {
            parent: relation('orders', { required: true, onDelete: 'cascade' }),
            order_name: text(),
            field: text({ required: true }),
            name: text(),
            file: file(),
            size: int(),
            uploaded_by: relation('users', { onDelete: 'setNull' }),
        },
        indexes: [{ fields: ['parent'] }],
        rules: {
            read: notGuest,
            create: row => and(notGuest(), eq(row.uploaded_by, user.id)),
            delete: notGuest,
        },
    }),
    // The rows of the table `lines`
    order_lines: collection({
        fields: {
            // `order` is a word of SQL, which a name cannot be
            parent: relation('orders', { required: true, onDelete: 'cascade' }),
            position: int({ required: true, default: 0 }),
            // The kind of the row, from `rowKinds` of the host
            kind: text({ required: true, default: 'line' }),
            note: text(),
            item: text(),
            qty: real(),
            rate: real(),
            amount: real(),
            // A Person column: core does not check a row of this collection, the relation does
            who: relation('users', { onDelete: 'setNull' }),
        },
        indexes: [{ fields: ['parent'] }],
        rules: forEachButGuests,
    }),
})
