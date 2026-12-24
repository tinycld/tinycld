import type { Connection } from '@ferrobase/client'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'

/**
 * Calls `onChange` after each change of a user: a new one, another name, role or state, or a delete. It gives no data, so
 * it loads no user. `logName` names the reader in the log. The result ends it.
 */
export function watchUsers(
    connection: Pick<Connection, 'channel'>,
    { onChange, logName }: { onChange: () => void; logName: string }
): () => void {
    const channel = connection.channel('core.personsChanged', null, {
        onMessage: onChange,
        onGap: onChange,
        // A signal before the start of the subscription, or while the socket was down, is lost
        onReady: onChange,
        onClose(error) {
            // The list still loads, and is read again when its screen opens
            if (!isSessionEnd(error)) {
                log.warn(logName, 'the subscription ended', { code: error.code })
            }
        },
    })
    return () => channel.close()
}
