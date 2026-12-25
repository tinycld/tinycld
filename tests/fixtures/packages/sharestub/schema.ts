import {
    bool,
    collection,
    date,
    defineSchema,
    enumOf,
    eq,
    file,
    int,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'

const documents = collection({
    fields: {
        title: text({ required: true }),
        content: file({ required: true, maxBytes: 5_000_000 }),
        owner: relation('users', { required: true, onDelete: 'cascade' }),
    },
    indexes: [{ fields: ['owner'] }],
    rules: { read: row => eq(row.owner, user.id) },
})

// The collection of the recipe "Share links" of CONVERSION.md. The test user makes each link, and nobody leaves
const share_links = collection({
    fields: {
        token: text({ required: true }),
        role: enumOf(['viewer', 'commentor', 'editor'], { required: true }),
        is_active: bool({ required: true }),
        expires_at: date(),
        document: relation('documents', { required: true, onDelete: 'cascade' }),
        // Who holds the access. Nobody leaves, so it has no mark for the offboard
        owner: relation('users', { onDelete: 'setNull' }),
        downloads: int({ required: true, default: 0 }),
        day_downloads: int({ required: true, default: 0 }),
        download_day: text(),
    },
    indexes: [{ fields: ['token'], unique: true }, { fields: ['document'] }],
    rules: {},
})

export default defineSchema({ documents, share_links })
