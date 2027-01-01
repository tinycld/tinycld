import { hooks, reject } from 'ferrobase:server'
import { serverLimit } from '@tinycld/core/server/internal/quota/limits'
import {
    LIMITS_ANSWER,
    LIMITS_QUESTION,
} from '@tinycld/core/server/internal/sharing/limits-question'
import type { DownloadLimits } from '@tinycld/core/server/sharing/downloads'

/**
 * The limits of the operator for the downloads of one share link. Only server code of core can call it: in the code of
 * another package, `config` has the settings of that package. That code uses `countShareDownload`.
 */
export const shareDownloadLimits = (): DownloadLimits => ({
    lifetime: serverLimit('shareDownloadsPerLink'),
    perDay: serverLimit('shareDownloadsPerLinkPerDay'),
})

hooks.before('core/settings', 'create', ({ record }) => {
    if (record.app !== LIMITS_QUESTION.app || record.name !== LIMITS_QUESTION.name) return
    throw reject(LIMITS_ANSWER, JSON.stringify(shareDownloadLimits()))
})
