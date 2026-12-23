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
        // `shared/lib/avatar` reads and checks the three texts: a text field has no maximum length
        avatar_crop: text(),
        avatar_color: text(),
        avatar_emoji: text(),
        metadata: json(),
    },
    fieldRules: {
        // A manager can take away a picture that must not be there
        avatar: { read: ownRowOrNotGuest, write: userOrManager },
        avatar_crop: ownText,
        avatar_color: ownText,
        avatar_emoji: ownText,
        // With no write rule, only server code writes it
        metadata: { read: userOrManager },
    },
})
