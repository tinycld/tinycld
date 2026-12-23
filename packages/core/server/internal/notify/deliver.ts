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
    /** One key gives a user one notification. */
    key: string
    /** At most `MAX_USERS`. */
    userIds: string[]
    request: NotificationRequest
}

export const deliverJob = (pkg: string) => `${pkg}.notify.deliver`

/**
 * The most users of one job. A job for each user is slow, because each run of a job starts the server code again
 * (docs/v1/notify-speed.md). All rows of a group are in one transaction, which has 1 s.
 */
export const MAX_USERS = 40

/** Writes the row of a user. False when there is no new one. */
async function writeRow(
    tx: Tx,
    { id, userId }: { id: string; userId: string },
    request: NotificationRequest,
    pkg: string,
    log: NotifyServer['log']
): Promise<boolean> {
    // The job ran before, or a call with the same key was first
    if ((await tx.get('core/notifications', id)) !== null) return false
    const { type, title, body = null, path = null, record = null, details = null } = request
    const decision = await decideFor(tx, pkg, { type, userId, record })
    const extra = { type, user: userId, record: record?.id ?? null }
    if (decision === 'hidden') {
        log.info('notify.deliver', 'the user has no access, and gets no notification', extra)
    }
    if (decision === 'unknown_kind') {
        log.warn('notify.deliver', 'no package gives this type now', extra)
    }
    if (decision !== 'deliver') return false
    await tx.create('core/notifications', {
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
    })
    return true
}

/** `attempt` is 1 for the first time that the job runs. */
export async function deliver(
    { key, userIds, request }: DeliverPayload,
    attempt: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<void> {
    const { jobs, log } = server
    const people = await Promise.all(
        userIds.map(async userId => ({ userId, id: await notificationId(pkg, key, userId) }))
    )
    const [first] = people
    if (first === undefined) return
    if (attempt > 1 && people.length > 1) {
        // One user made the group fail, and the others must not wait for that user
        await db.transaction(
            async () => {
                for (const { userId } of people) {
                    const one: DeliverPayload = { key, userIds: [userId], request }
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
            const written: string[] = []
            for (const person of people) {
                if (await writeRow(tx, person, request, pkg, log)) written.push(person.id)
            }
            await enqueuePushes(written, Date.now() + PUSH_WAIT_MS, pkg, server)
        },
        { key: `notify-${first.id}` }
    )
}
