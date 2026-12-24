import type { NotificationRequest } from '@tinycld/core/server/internal/notify/request'

/** Puts the delivery to one user in a job of the package. `request` comes from `checkedRequest`. */
export type OwnSender = (userId: string, request: NotificationRequest) => Promise<void>

// Each start of the server code makes the same list, so it is no state that one call leaves for the next
const senders = new Map<string, OwnSender>()

/**
 * A client asks core, but the job must be of the package of the kind: `canRead` gets the `db` of the job, and the one of
 * core cannot read the collections of another package.
 */
export function addOwnSender(pkg: string, send: OwnSender): void {
    senders.set(pkg, send)
}

export const ownSenderOf = (pkg: string) => senders.get(pkg)
