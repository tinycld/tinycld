import { progressFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
import { withSecondRefresh } from '@tinycld/core/client/internal/lib/second-refresh'

/** The `fetch` of `Auth`. The interim of G114: when the gap closes, `progressFetch` alone is sufficient. */
export const sessionFetch = withSecondRefresh(progressFetch)
