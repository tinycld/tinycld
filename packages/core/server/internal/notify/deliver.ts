// The job that makes the notifications of a group of users.

import type { Db, Tx } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { enqueuePushes, PUSH_WAIT_MS } from '@tinycld/core/server/internal/notify/push'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'
import {
    type NotificationRequest,
    notificationId,
} from '@tinycld/core/server/internal/notify/request'

export interface DeliverPayload {
    /** One key gives a user one notification of a type. */
    key: string
    /** At most `MAX_USERS`. */
    userIds: string[]
    /** The number of the group in its call: 0, 1, 2, … */
    group: number
    request: NotificationRequest
}

export const deliverJob = (pkg: string) => `${pkg}.notify.deliver`

/**
 * The most users of one job. A job for each user is slow, because each run of a job starts the server code again
 * (docs/v1/notify-speed.md). All rows of a group are in one transaction, which has 1 s.
 */
export const MAX_USERS = 40

/**
 * The pushes of each group start this much later than those of the group before. The server sends to 16 devices at one time,
 * so the pushes of a crowd that start together wait for one another, and the last ones pass their limit.
 */
const GROUP_DELAY_MS = 1000

interface Person {
    /** Of the notification. */
    id: string
    userId: string
}

/** Writes the rows of the users who get a new one, and gives the ids of these rows. */
async function writeRows(
    tx: Tx,
    people: Person[],
    request: NotificationRequest,
    pkg: string,
    log: NotifyServer['log']
): Promise<string[]> {
    const { type, title, body = null, path = null, record = null, details = null } = request
    const ids = people.map(({ id }) => id)
    const rows = await tx.find('core/notifications', { where: { id: { _in: ids } } })
    const known = new Set(rows.map(({ id }) => id))
    // For the others, the job ran before, or a call with the same key was first
    const fresh = people.filter(({ id }) => !known.has(id))
    if (fresh.length === 0) return []

    const userIds = fresh.map(({ userId }) => userId)
    const decisions = await decideFor(tx, pkg, { type, userIds, record })
    for (const [user, decision] of decisions) {
        const extra = { type, user, record: record?.id ?? null }
        if (decision === 'hidden') {
            log.info('notify.deliver', 'the user has no access, and gets no notification', extra)
        }
        if (decision === 'unknown_kind') {
            log.warn('notify.deliver', 'no package gives this type now', extra)
        }
    }
    const delivered = fresh.filter(({ userId }) => decisions.get(userId) === 'deliver')
    if (delivered.length === 0) return []
    await tx.batch(
        delivered.map(({ id, userId }) => ({
            create: 'core/notifications',
            record: {
                id,
                user: userId,
                type,
                package: pkg,
                title,
                body,
                path,
                record_collection: record?.collection ?? null,
                record_id: record?.id ?? null,
                details,
                is_read: false,
                is_dismissed: false,
                created_at: Date.now(),
            },
        }))
    )
    return delivered.map(({ id }) => id)
}

/** `attempt` is 1 for the first time that the job runs. */
export async function deliver(
    { key, userIds, group, request }: DeliverPayload,
    attempt: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<void> {
    const { jobs, log } = server
    const people = await Promise.all(
        userIds.map(async userId => ({
            userId,
            id: await notificationId(pkg, key, request.type, userId),
        }))
    )
    const [first] = people
    if (first === undefined) return
    if (attempt > 1 && people.length > 1) {
        // One user made the group fail, and the others must not wait for that user
        await db.transaction(
            async () => {
                for (const { userId } of people) {
                    const one: DeliverPayload = { key, userIds: [userId], group, request }
                    await jobs.enqueue(deliverJob(pkg), one)
                }
            },
            { key: `notify-split-${first.id}` }
        )
        return
    }
    // The question about the access is in the transaction. A user who loses the access before it gets no row, and one who
    // loses it later has a row that `withdrawNotifications` finds.
    await db.transaction(
        async tx => {
            const written = await writeRows(tx, people, request, pkg, log)
            await enqueuePushes(written, Date.now() + PUSH_WAIT_MS, pkg, server, {
                delay: group * GROUP_DELAY_MS,
            })
        },
        { key: `notify-${first.id}` }
    )
}
