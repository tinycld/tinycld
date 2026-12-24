import type { Connection } from '@ferrobase/client'
import type { Rpc } from '@tinycld/core/ferrobase-rpc'
import type { OwnNotification } from '@tinycld/core/shared/internal/lib/notify/own-notification'

/**
 * Asks the server for a notification of the signed-in user. The promise rejects with no network, and a lost answer
 * (`unknown_outcome`) does not say if the row comes: a second call can give a second row.
 */
export const notifySelf = (connection: Connection, notification: OwnNotification) =>
    // The app has one type of connection, which knows no function
    (connection as Connection<Rpc>).call('core.notifySelf', notification)
