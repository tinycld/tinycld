import { serverLimit } from '@tinycld/core/server/internal/quota/limits'
import type { DownloadLimits } from '@tinycld/core/server/sharing/downloads'

/**
 * The limits of the operator for the downloads of one share link. Only server code of core can call it: in the code of
 * another package, `config` has the settings of that package.
 */
export const shareDownloadLimits = (): DownloadLimits => ({
    lifetime: serverLimit('shareDownloadsPerLink'),
    perDay: serverLimit('shareDownloadsPerLinkPerDay'),
})
