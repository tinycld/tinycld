import {
    and,
    collection,
    date,
    enumOf,
    eq,
    ne,
    or,
    relation,
    text,
    user,
} from '@ferrobase/client/schema'
import { NAME_BYTES } from './limits'
import { isOwnerOrAdmin } from './roles'

const isOwner = () => eq(user.role, 'owner')

export const packageState = {
    // A record of the organization: with no update and no delete rule, a decision stays as it was made
    terms_decisions: collection({
        fields: {
            package: text({ required: true, maxBytes: NAME_BYTES }),
            // `isTermsVersion` takes 50 letters, digits and signs of one byte
            terms_version: text({ required: true, maxBytes: 50 }),
            decision: enumOf(['accepted', 'declined'], { required: true }),
            // `restrict`: the row of a user with a decision cannot go away
            user: relation('users', { required: true, onDelete: 'restrict' }),
            decided_at: date(),
        },
        indexes: [{ fields: ['user'] }],
        // Each client must know which package is open, and not who opened it
        fieldRules: { user: { read: isOwnerOrAdmin } },
        rules: {
            read: row => or(isOwnerOrAdmin(), eq(row.decision, 'accepted')),
            // `required` refuses only null, not an empty text
            create: row =>
                and(
                    isOwner(),
                    eq(row.user, user.id),
                    ne(row.package, ''),
                    ne(row.terms_version, '')
                ),
        },
    }),
    // The client does not show a hidden app. It is no access control.
    hidden_apps: collection({
        fields: { package: text({ required: true, maxBytes: NAME_BYTES }) },
        indexes: [{ fields: ['package'], unique: true }],
        rules: {
            read: () => and(),
            create: row => and(isOwner(), ne(row.package, '')),
            delete: isOwner,
        },
    }),
}
