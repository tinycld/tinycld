import { hooks, reject } from 'ferrobase:server'
import { offboardRules } from '@tinycld/core/server/internal/automation/offboard'
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'
import { offboardAccount } from '@tinycld/core/server/internal/offboard/account'
import { checkTransfer, offboardReports } from '@tinycld/core/server/internal/reports/offboard'

// For the work of all packages: a guest can read almost nothing, so the work would be lost for the others. In the phase
// `before`, which ends before the first `hooks.offboard`: the hook of a package with a name before `core` runs before ours.
hooks.offboard.before(async ({ user, to, db }) => {
    if (to?.role === 'guest') {
        throw reject('guest_heir', 'A guest cannot take the work. Choose another person.')
    }
    await checkTransfer({ user, to, db })
})

// The one `hooks.offboard` of core. It is in the transaction of the delete, so a refusal of a package takes all of it back.
// A part of core with rows of a user adds the call of its own function here: see "A part of core" in CONVERSION.md.
// `db` has full authority: each part says what it skips and why that is safe.
hooks.offboard(async ({ user, to, actor, self, db }) => {
    // First: it can refuse the delete, so no other work is done for a delete that does not end
    const reports = await offboardReports({ user, to, actor, self, db })
    await offboardNotifications({ user })
    await offboardAccount({ user, db })
    return { ...reports, ...(await offboardRules({ user, to, db })) }
})
