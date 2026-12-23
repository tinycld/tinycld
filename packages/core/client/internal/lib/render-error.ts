import { logFailure } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { isChunkLoadError } from 'one'

const CONTEXT = 'core.error-boundary'

/** The one report of an error that a boundary caught. */
export function reportRenderError(error: Error): void {
    // The usual cause is a new version on the server, and One loads the page again
    if (isChunkLoadError(error)) log.warn(CONTEXT, error.message)
    else logFailure(CONTEXT, error)
}
