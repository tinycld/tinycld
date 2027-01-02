import { db, hooks, rpc } from 'ferrobase:server'
import { refuseGuest } from '@tinycld/core/server/internal/automation/call-checks'
import { catalog } from '@tinycld/core/server/internal/automation/catalog'
import { CORE_SHAPE } from '@tinycld/core/server/internal/automation/core-shape'
import { sendEmail } from '@tinycld/core/server/internal/automation/email'
import { addEntries, provideTriggerParts } from '@tinycld/core/server/internal/automation/entries'
import {
    MENTION_PARTS,
    MENTION_TRIGGER,
} from '@tinycld/core/server/internal/automation/mention-trigger'
import { notifyOwner } from '@tinycld/core/server/internal/automation/notify-owner'
import { postWebhook } from '@tinycld/core/server/internal/automation/webhook'
import {
    CORE_AUTOMATION,
    CORE_PKG_SLUG,
} from '@tinycld/core/shared/internal/lib/automation/core-defs'

// Before the first read of the entries: each hook that they bind calls the engine
import '@tinycld/core/server/internal/automation/engine'
// Before the entries of core: it binds a hook for each entry that comes after it
import '@tinycld/core/server/internal/automation/record-checks'

// An area of core imports it from here, so that the entries of core are there before the call
export { provideTriggerParts } from '@tinycld/core/server/internal/automation/entries'

addEntries(
    CORE_PKG_SLUG,
    CORE_AUTOMATION,
    {
        server: { hooks, db, rpc },
        schema: CORE_SHAPE,
        actions: {
            // The create rule of `core/label_assignments` asks it: a label of all, or an own label of the owner
            'apply-label': { mayUseRecord: { label: async () => true } },
        },
    },
    {
        waiting: [],
        sends: { notify: notifyOwner, 'post-webhook': postWebhook, 'send-email': sendEmail },
    }
)
provideTriggerParts(MENTION_TRIGGER, MENTION_PARTS)

export const automationCatalog = rpc.define(
    'core.automationCatalog',
    (_args: null, { user }) => {
        refuseGuest(user)
        return catalog()
    },
    { scope: 'read' }
)
