import { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { withSecondRefresh } from '@tinycld/core/client/internal/lib/second-refresh'

/** The `fetch` of `Auth`, with one interim: when G114 closes, `withSecondRefresh` goes away. */
export const sessionFetch = withSecondRefresh(progressFetch)
