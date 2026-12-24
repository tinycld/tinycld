/**
 * The `fetch` of `Auth`. A browser has no second renewal beside a slow one, as native has: the browser would give it the
 * cookie of that moment, and after a sign-in in another tab that is the cookie of another session.
 */
export { progressFetch as sessionFetch } from '@tinycld/core/client/internal/lib/progress-fetch'
