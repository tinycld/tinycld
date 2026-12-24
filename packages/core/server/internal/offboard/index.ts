import { hooks } from 'ferrobase:server'
import { offboardRules } from '@tinycld/core/server/internal/automation/offboard'
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'
import { offboardAccount } from '@tinycld/core/server/internal/offboard/account'
import { offboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'

// The one `hooks.offboard` of core. It is in the transaction of the delete, so a refusal of a package takes all of it back.
// A part of core with rows of a user adds the call of its own function here: see "A part of core" in CONVERSION.md.
// `db` has full authority: each part says what it skips and why that is safe.
hooks.offboard(async ({ user, to, self, db }) => {
    // One start and one limit for all parts
    const deadline = offboardDeadline({ self })
    // First, because it can refuse the delete
    const counts = await offboardRules({ user, to, self, db, deadline })
    await offboardNotifications({ user })
    deadline.check()
    await offboardAccount({ user, db, deadline })
    return counts
})
