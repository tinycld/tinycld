import type { ReadDb } from 'ferrobase:server'
import {
    type DeliverPayload,
    deliver,
    deliverJob,
    MAX_USERS,
} from '@tinycld/core/server/internal/notify/deliver'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { type PushPayload, pushJob, sendPushes } from '@tinycld/core/server/internal/notify/push'
import {
    checkedRequest,
    type NotificationRequest,
} from '@tinycld/core/server/internal/notify/request'

/** The package's own objects of `ferrobase:server`. */
export type NotifyServer = Pick<
    typeof import('ferrobase:server'),
    'jobs' | 'log' | 'newId' | 'push'
>

export interface NotifyOptions {
    /**
     * Each user gets one notification for a key, also when the call runs again. An `after` hook needs it. It names the
     * change and not only the record, such as `note:<id>:<_version>`: the same key later sends nothing.
     */
    key?: string
}

export interface Notifications {
    /**
     * Sends a notification to each user who has the access and did not switch the type off. In a hook or a transaction,
     * it goes out only after the commit. It throws for a request that is wrong.
     */
    notifyUsers(
        userIds: readonly string[],
        request: NotificationRequest,
        options?: NotifyOptions
    ): Promise<void>
    /** The same for the owner and each active admin. `db` needs full authority. */
    notifyAdministrators(
        db: Pick<ReadDb, 'find'>,
        request: NotificationRequest,
        options?: NotifyOptions
    ): Promise<void>
}

/**
 * Binds the delivery to a package. Call it one time, at the top of the server entry of the package. It defines the jobs
 * `<package>.notify.deliver` and `<package>.notify.push`, which have the rights of the package.
 */
export function bindNotifications(server: NotifyServer, pkg: string): Notifications {
    const { jobs, newId } = server
    jobs.define<DeliverPayload>(deliverJob(pkg), ({ payload, job, db }) =>
        deliver(payload, job.attempt, db, pkg, server)
    )
    jobs.define<PushPayload>(pushJob(pkg), ({ payload, job, db }) =>
        sendPushes(payload, job.attempt, db, pkg, server)
    )

    const notifyUsers: Notifications['notifyUsers'] = async (userIds, request, options = {}) => {
        const checked = checkedRequest(pkg, request)
        const key = options.key ?? newId()
        const users = [...new Set(userIds)]
        for (let start = 0; start < users.length; start += MAX_USERS) {
            const payload: DeliverPayload = {
                key,
                userIds: users.slice(start, start + MAX_USERS),
                request: checked,
            }
            await jobs.enqueue(deliverJob(pkg), payload)
        }
    }
    return {
        notifyUsers,
        async notifyAdministrators(db, request, options) {
            const people = await activeUsers(db, { roles: ['owner', 'admin'] })
            await notifyUsers(
                people.map(({ id }) => id),
                request,
                options
            )
        },
    }
}
