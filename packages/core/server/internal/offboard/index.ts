import { hooks, jobs, reject } from 'ferrobase:server'
import { startCleanUp } from '@tinycld/core/server/internal/automation/deleted-owner'
import { offboardRules } from '@tinycld/core/server/internal/automation/offboard'
import { offboardNotifications } from '@tinycld/core/server/internal/notify/deleted-user'
import { offboardAccount } from '@tinycld/core/server/internal/offboard/account'
import { offboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { removerOf } from '@tinycld/core/server/internal/offboard/remover'
import { offboardReports } from '@tinycld/core/server/internal/reports/offboard'

// The one `hooks.offboard` of core. It is in the transaction of the delete, so a refusal of a package takes all of it back.
// A part of core with rows of a user adds the call of its own function here: see "A part of core" in CONVERSION.md.
// `db` has full authority: each part says what it skips and why that is safe.
hooks.offboard(async ({ user, to, actor, self, db }) => {
    // For each package, also one whose part ran before: the refusal takes the whole delete back (owner decision,
    // 2027-01-01). A guest gets nothing that a share did not give them
    // Each role but these three is a guest, also an unknown one
    if (to !== null && !['owner', 'admin', 'member'].includes(to.role)) {
        throw reject(
            'offboard_guest_heir',
            'A guest cannot get the work of another person. Choose a member, an admin or an owner.'
        )
    }
    const remover = self ? await removerOf(user.id, db) : null
    // One start and one limit for all parts
    const deadline = offboardDeadline({ remover, to })
    // Each part first checks all that can refuse the delete, and writes nothing. Two refusals can come after a write, and
    // the rollback of the transaction protects both: the end of the time, and rules that are too large in all, which
    // shows only at their writes. So the rules write first
    const writeRules = await offboardRules({ user, to, self, db, deadline })
    const writeReports = await offboardReports({ user, to, actor, self, db, deadline })
    const rules = await writeRules()
    const reports = await writeReports()
    // It takes a part of the time that is left, and a job does the rest of the work
    await startCleanUp(db, user.id, { jobs, deadline })
    deadline.check()
    await offboardNotifications({ user })
    deadline.check()
    await offboardAccount({ user, db, deadline })
    return { ...reports, ...rules }
})
