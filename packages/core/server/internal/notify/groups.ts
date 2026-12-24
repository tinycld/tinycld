// How the users of a delivery go to jobs. Pure, so its test needs no server.

/**
 * The most users that get their rows in one job. A job for each user is slow, because each run of a job starts the server
 * code again (docs/v1/notify-speed.md). All rows of a group are in one transaction, which has 1 s.
 */
export const MAX_USERS = 40

export function* groupsOf<T>(all: readonly T[], size: number) {
    for (let start = 0; start < all.length; start += size) yield all.slice(start, start + size)
}

/**
 * The groups of users for this run of a delivery. With more than one group, each of them goes to a job of its own.
 *
 * A group that fails goes on as two halves. One user can make it fail, and the others must not wait for that user. A busy
 * server too, and that one must not get a job for each user.
 */
export function deliveryGroups(userIds: readonly string[], attempt: number): string[][] {
    const half = Math.ceil(userIds.length / 2)
    const size = attempt > 1 ? Math.min(half, MAX_USERS) : MAX_USERS
    return [...groupsOf(userIds, size)]
}
