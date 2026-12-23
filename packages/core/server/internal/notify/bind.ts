import {
    type DeliverPayload,
    deliver,
    deliverJob,
    MAX_USERS,
} from '@tinycld/core/server/internal/notify/deliver'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import { type PushPayload, pushJob, sendPushes } from '@tinycld/core/server/internal/notify/push'
import {
    checkedRequest,
    type NotificationRequest,
} from '@tinycld/core/server/internal/notify/request'
import {
    enqueueWithdraw,
    type WithdrawPayload,
    withdraw,
    withdrawJob,
} from '@tinycld/core/server/internal/notify/withdraw'

/** The package's own objects of `ferrobase:server`. */
export type NotifyServer = Pick<
    typeof import('ferrobase:server'),
    'jobs' | 'log' | 'newId' | 'push'
>

export interface NotifyOptions {
    /**
     * Each user gets one notification of a type for a key, also when the call runs again. An `after` hook needs it. It
     * names the event and not only the record, such as `note:<id>:<_version>`: the same key later sends nothing.
     */
    key?: string
}

/** In a hook or a transaction, each of these does its work only after the commit. They need no `db`. */
export interface Notifications {
    /**
     * Sends a notification to each user who has the access and did not switch the type off. It throws for a request that
     * is wrong.
     */
    notifyUsers(
        userIds: readonly string[],
        request: NotificationRequest,
        options?: NotifyOptions
    ): Promise<void>
    /** The same for the owner and each active admin of the time of the delivery. */
    notifyAdministrators(request: NotificationRequest, options?: NotifyOptions): Promise<void>
    /**
     * Deletes the notifications about a record: those of the users, or all of them when the record is gone. Call it in the
     * transaction that deletes the record or takes the access away. A job does the work, so a user can see the row for a
     * short time after the commit, but gets no push of a kind with the access `record`.
     *
     * A notification of a kind `self` or `administrators` that waits for its delivery still comes: core does not ask if
     * its record is there.
     */
    withdrawNotifications(record: RecordRef, userIds?: readonly string[]): Promise<void>
}

type AdministratorsPayload = Pick<DeliverPayload, 'key' | 'request'>

const administratorsJob = (pkg: string) => `${pkg}.notify.administrators`

/**
 * Binds the delivery to a package. Call it one time, at the top of the server entry of the package. It defines the jobs
 * `<package>.notify.…`, which have the rights of the package.
 */
export function bindNotifications(server: NotifyServer, pkg: string): Notifications {
    const { jobs, newId } = server

    async function enqueueDeliveries(userIds: readonly string[], base: AdministratorsPayload) {
        const users = [...new Set(userIds)]
        for (let start = 0; start < users.length; start += MAX_USERS) {
            const payload: DeliverPayload = {
                ...base,
                userIds: users.slice(start, start + MAX_USERS),
                group: start / MAX_USERS,
            }
            await jobs.enqueue(deliverJob(pkg), payload)
        }
    }

    // The caller can have only the rights of a user, who cannot read who is an administrator. The job has full authority.
    jobs.define<AdministratorsPayload>(administratorsJob(pkg), async ({ payload, db }) => {
        const people = await activeUsers(db, { roles: ['owner', 'admin'] })
        await enqueueDeliveries(
            people.map(({ id }) => id),
            payload
        )
    })
    jobs.define<DeliverPayload>(deliverJob(pkg), ({ payload, job, db }) =>
        deliver(payload, job.attempt, db, pkg, server)
    )
    jobs.define<PushPayload>(pushJob(pkg), ({ payload, job, db }) =>
        sendPushes(payload, job.attempt, db, pkg, server)
    )
    jobs.define<WithdrawPayload>(withdrawJob(pkg), ({ payload, db }) => withdraw(payload, db))

    const checkedBase = (request: NotificationRequest, options: NotifyOptions = {}) => ({
        key: options.key ?? newId(),
        request: checkedRequest(pkg, request),
    })
    return {
        async notifyUsers(userIds, request, options) {
            await enqueueDeliveries(userIds, checkedBase(request, options))
        },
        async notifyAdministrators(request, options) {
            await jobs.enqueue(administratorsJob(pkg), checkedBase(request, options))
        },
        withdrawNotifications: (record, userIds) => enqueueWithdraw(record, userIds, pkg, server),
    }
}
