import { FerrobaseError } from '@ferrobase/client'
import type { Auth } from '@ferrobase/client/auth'
import { isNoAnswer } from '@tinycld/core/client/lib/auth'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { currentSession } from '@tinycld/core/client/lib/session'

/**
 * Ends the waits of the client after failed requests: it renews the session now, and connects the live connection now.
 * The web client does this by itself when the network or the page comes back. A device has no such event.
 */
export function renewSessionNow(auth: Auth | undefined = currentSession()?.auth): void {
    auth?.renewNow().catch((error: unknown) => {
        // The next request tries again, and a session that ended has its own screen
        if (isNoAnswer(error) || isSessionEnd(error)) {
            log.debug('core.session.renew', 'the session was not renewed', { error })
            return
        }
        const detail = error instanceof FerrobaseError ? { code: error.code } : { error }
        log.warn('core.session.renew', 'the session was not renewed', detail)
    })
}
