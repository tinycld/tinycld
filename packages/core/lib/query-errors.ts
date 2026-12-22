import { isSessionEnd, isUnreached, logFailure } from '@tinycld/core/lib/errors'
import { log } from '@tinycld/core/lib/logger'

/**
 * A read that the server refused for a reason the person caused, which the screen shows as its own state. It is thrown,
 * so that the query keeps it as an error state, and it is logged as information: it is not a bug.
 */
export class QueryRefusal extends Error {}

/**
 * The one handler for a failed `useQuery`, which gives its error only as state: without this handler a failure that a
 * screen does not show would leave no trace.
 */
export function reportQueryError(error: unknown, queryKey: readonly unknown[]): void {
    if (isSessionEnd(error)) {
        log.info('query.session-ended', 'a query was refused because the session ended', {
            queryKey,
        })
        return
    }
    if (error instanceof QueryRefusal) {
        log.info('query.refused', error.message, { queryKey })
        return
    }
    if (isUnreached(error)) {
        log.info('query.offline', 'a query could not reach the server', { queryKey })
        return
    }
    logFailure('query.error', error, { queryKey })
}
