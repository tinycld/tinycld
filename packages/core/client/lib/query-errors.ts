import { isSessionEnd, isUnreached, logFailure } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { isChunkLoadError } from 'one'

/**
 * A read that the server refused for a reason the person caused, which the screen shows as its own state. It is thrown,
 * so that the query keeps it as an error state, and it is logged as information: it is not a bug.
 */
export class QueryRefusal extends Error {}

/**
 * The one handler for a failed `useQuery`, which gives its error only as state: without this handler a failure that a
 * screen does not show would leave no trace. The log gets only the first part of the key, which names the query: the
 * others can be a text that the user typed.
 */
export function reportQueryError(error: unknown, [query]: readonly unknown[]): void {
    if (isSessionEnd(error)) {
        log.info('query.session-ended', 'a query was refused because the session ended', { query })
        return
    }
    if (error instanceof QueryRefusal) {
        log.info('query.refused', error.message, { query })
        return
    }
    if (isUnreached(error)) {
        log.info('query.offline', 'a query could not reach the server', { query })
        return
    }
    if (isChunkLoadError(error)) {
        // As for a page: the network is away, or the server has a new version. It is no defect of the code.
        log.warn('query.chunk', error instanceof Error ? error.message : String(error), { query })
        return
    }
    logFailure('query.error', error, { query })
}
