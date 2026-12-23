import { addEntries } from '@tinycld/core/server/internal/notify/entries'
import type { NotificationKind } from '@tinycld/core/server/internal/notify/kinds'

export type {
    NotificationKind,
    Reader,
    RecordRef,
} from '@tinycld/core/server/internal/notify/kinds'

/**
 * Gives the kinds of notification of a package. Call it one time, at the top of the server entry of the package. An
 * error in a kind stops the load of the server code.
 */
export function provideNotificationKinds(pkg: string, kinds: readonly NotificationKind[]): void {
    addEntries(pkg, kinds)
}
