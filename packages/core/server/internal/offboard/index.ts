import { hooks, reject } from 'ferrobase:server'
import { offboardRules } from '@tinycld/core/server/internal/automation/offboard'
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'
import { offboardAccount } from '@tinycld/core/server/internal/offboard/account'

// The one `hooks.offboard` of core. It is in the transaction of the delete, so a refusal of a package takes all of it back.
// A part of core with rows of a user adds the call of its own function here: see "A part of core" in CONVERSION.md.
// `db` has full authority: each part says what it skips and why that is safe.
hooks.offboard(async ({ user, to, db }) => {
    // First, for the work of all packages: a guest can read almost nothing, so the work would be lost for the others
    if (to?.role === 'guest') {
        throw reject('guest_heir', 'A guest cannot take the work. Choose another person.')
    }
    await offboardNotifications({ user })
    await offboardAccount({ user, db })
    return offboardRules({ user, to, db })
})
