// The job that `ferrobase.upgrades.resultJob` of the app names: Ferrobase enqueues it after each automatic update of
// apps, with the result.
import { jobs, log } from 'ferrobase:server'
import { notifyUsers } from '@tinycld/core/server/internal/notify'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { resultOf, upgradeNotice } from '@tinycld/core/server/internal/upgrades/notice'

jobs.define(
    'upgrade-result',
    async ({ payload, db }) => {
        const notice = upgradeNotice(payload)
        const { runId, state, code } = resultOf(payload)
        log.info('core.upgrade-result', 'an automatic update of apps ended', { runId, state, code })
        if (notice === null) return
        const request = { type: 'core.upgrade_result', ...notice }
        // A job that runs again makes no second notice
        const options = { key: `upgrade:${runId}` }
        const idsOf = async (role: 'owner' | 'admin') =>
            (await activeUsers(db, { roles: [role] })).map(({ id }) => id)
        const toPage = { ...request, path: '/a/settings/updates' }
        await notifyUsers(await idsOf('owner'), toPage, options)
        // Only an owner can open that page
        await notifyUsers(await idsOf('admin'), request, options)
    },
    // Nobody else hears of this update, so the runs go on for some hours, as those of `notifyAdministrators`
    { attempts: 12 }
)
