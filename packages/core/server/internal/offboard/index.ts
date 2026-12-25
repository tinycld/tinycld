import { hooks } from 'ferrobase:server'
import { offboardRules } from '@tinycld/core/server/internal/automation/offboard'
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'
import { offboardAccount } from '@tinycld/core/server/internal/offboard/account'
import { offboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { checkTransfer, offboardReports } from '@tinycld/core/server/internal/reports/offboard'

// In the phase `before`, because Ferrobase gives the reports to the new owner after it
hooks.offboard.before(({ user, to, db }) => checkTransfer({ user, to, db }))

// The one `hooks.offboard` of core. It is in the transaction of the delete, so a refusal of a package takes all of it back.
// A part of core with rows of a user adds the call of its own function here: see "A part of core" in CONVERSION.md.
// `db` has full authority: each part says what it skips and why that is safe.
hooks.offboard(async ({ user, to, actor, self, db }) => {
    // One start and one limit for all parts
    const deadline = offboardDeadline({ self, to })
    // These two first, because they can refuse the delete. The rules come second: their clean-up takes a part of the time
    // that is left, and a job does the rest of it
    const reports = await offboardReports({ user, to, actor, self, db, deadline })
    const rules = await offboardRules({ user, to, self, db, deadline })
    await offboardNotifications({ user })
    deadline.check()
    await offboardAccount({ user, db, deadline })
    return { ...reports, ...rules }
})
