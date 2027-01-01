// The parts of the trigger "I'm mentioned in a comment". `core-defs.ts` has its definition.

import type { CoreTriggerParts } from '@tinycld/core/server/internal/automation/parts'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'

export const MENTION_TRIGGER = `${CORE_PKG_SLUG}:mentioned-in-comment`

export const MENTION_PARTS: CoreTriggerParts = {
    // The hook of the comment stores the mention, so no `tx` of a rule marks it. Without this, two rules that answer
    // each other with a mention never stop
    causeOf: ({ comment_collection, comment_id }) => ({
        collection: String(comment_collection),
        id: String(comment_id),
    }),
}
