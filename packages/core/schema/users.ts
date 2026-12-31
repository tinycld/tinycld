import {
    eq,
    extendUsers,
    file,
    json,
    or,
    text,
    user,
    userOrManager,
} from '@ferrobase/client/schema'
import { AVATAR_THUMBS } from '../shared/internal/lib/avatar-thumbs'
import { notGuest } from './roles'

type UserRow = Parameters<typeof userOrManager>[0]

const isOwnRow = (row: UserRow) => eq(row.id, user.id)

// A guest sees the name of the others, and not their pictures.
const ownRowOrNotGuest = (row: UserRow) => or(isOwnRow(row), notGuest())

const ownText = { read: ownRowOrNotGuest, write: isOwnRow }

/**
 * The fields that the app adds to `users` of Ferrobase. `users.ts` in the root of the app gives them to the server. A
 * component reads the collection with `useUsers`.
 */
export default extendUsers({
    fields: {
        // The limit is the one of the old app
        avatar: file({ types: ['image/*'], maxBytes: 5 * 1024 * 1024, thumbs: AVATAR_THUMBS }),
        // Each user writes them, and a text field has no maximum length: `server/internal/org/user-bounds.ts` checks them.
        // A new field that a user writes needs its check there too: the clients load it for each user.
        avatar_crop: text(),
        avatar_color: text(),
        avatar_emoji: text(),
        // Server code writes it, and the same file permits 16 KiB of JSON
        metadata: json(),
    },
    fieldRules: {
        // A manager writes it too, so that a picture that must not be there can go. The rule also permits another
        // picture in its place, and no screen of core does either
        avatar: { read: ownRowOrNotGuest, write: userOrManager },
        avatar_crop: ownText,
        avatar_color: ownText,
        avatar_emoji: ownText,
        // With no write rule, only server code writes it
        metadata: { read: userOrManager },
    },
})
