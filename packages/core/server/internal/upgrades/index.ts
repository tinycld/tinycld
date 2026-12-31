// The job that `ferrobase.upgrades.resultJob` of the app names: Ferrobase enqueues it after each automatic update of
// apps, with the result.
import { jobs, log } from 'ferrobase:server'
import { notifyAdministrators } from '@tinycld/core/server/internal/notify'
import { resultOf, upgradeNotice } from '@tinycld/core/server/internal/upgrades/notice'

jobs.define(
    'upgrade-result',
    async ({ payload }) => {
        const notice = upgradeNotice(payload)
        const { runId, state, code } = resultOf(payload)
        log.info('core.upgrade-result', 'an automatic update of apps ended', { runId, state, code })
        if (notice === null) return
        await notifyAdministrators(
            { type: 'core.upgrade_result', ...notice, path: '/a/settings/updates' },
            // A job that runs again makes no second notice
            { key: `upgrade:${runId}` }
        )
    },
    { attempts: 5 }
)
