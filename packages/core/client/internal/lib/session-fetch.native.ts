import { withDeviceRemoval } from '@tinycld/core/client/internal/lib/notify/remove-at-sign-out'
import { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { withSecondRefresh } from '@tinycld/core/client/internal/lib/second-refresh'

/**
 * The `fetch` of `Auth`, with two interims. When G114 closes, `withSecondRefresh` goes away. When G129 closes,
 * `withDeviceRemoval` goes away.
 */
export const sessionFetch = withDeviceRemoval(withSecondRefresh(progressFetch))
