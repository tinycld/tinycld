// The parts of the trigger "I'm mentioned in a comment". `core-defs.ts` has its definition.

import type { CoreTriggerParts } from '@tinycld/core/server/internal/automation/parts'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'

export const MENTION_TRIGGER = `${CORE_PKG_SLUG}:mentioned-in-comment`

export const MENTION_PARTS: CoreTriggerParts = {
    // The mention is older than the run. A person who is disabled or deleted since then starts no rule, also none of the
    // organization
    async accepts({ mentioned_user }, { db }) {
        const person = await db.get('users', String(mentioned_user), {
            fields: ['disabled', 'deleted'],
        })
        return person !== null && person.disabled !== true && person.deleted !== true
    },
    // The hook of the comment stores the mention, so no `tx` of a rule marks it. Without this, two rules that answer
    // each other with a mention never stop
    causeOf: ({ comment_collection, comment_id }) => ({
        collection: String(comment_collection),
        id: String(comment_id),
    }),
}
