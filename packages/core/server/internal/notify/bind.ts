import type { Db, Tx } from 'ferrobase:server'
import {
    administratorsJob,
    type Call,
    DELIVER_RUNS,
    type DeliverPayload,
    deliver,
    deliverJob,
} from '@tinycld/core/server/internal/notify/deliver'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { mentionKey } from '@tinycld/core/server/internal/notify/mention-rows'
import {
    type MentionInput,
    type SendMention,
    sendMentions,
} from '@tinycld/core/server/internal/notify/mentions'
import { addOwnSender } from '@tinycld/core/server/internal/notify/own-senders'
import { activeUsers } from '@tinycld/core/server/internal/notify/people'
import {
    PUSH_RUNS,
    type PushPayload,
    pushJob,
    sendPushes,
} from '@tinycld/core/server/internal/notify/push'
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
import {
    enqueueWithdrawMentions,
    type LostMentions,
    WITHDRAW_MENTIONS_TRIES,
    type WithdrawMentionsPayload,
    withdrawMentions,
    withdrawMentionsJob,
} from '@tinycld/core/server/internal/notify/withdraw-mentions'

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

/** In a hook or a transaction, each of these notifies only after the commit. Only `notifyMentions` needs a `db`. */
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
    /**
     * Notifies the people whom a comment mentions, and stores the mentions. `bindComments` of `server/comments` calls it for
     * a comment collection. A package that has comments in another form calls it itself, in the transaction of the write,
     * and asks `commentProblem` of `shared/lib/comments` before it: with more than 40 people, this call only throws.
     *
     * Each person gets one notification for a comment, also after an edit. The author gets none, nor does a person who is
     * deleted or disabled, or who cannot read the target. For a text with no author, see `isOfServer`.
     */
    notifyMentions(db: Tx, input: MentionInput): Promise<void>
    /**
     * Deletes the mentions of the comments of a record that are gone, and their notifications. Call it one time in the
     * transaction that deletes comments or their record: it finds the replies of a deleted thread too. `bindComments` does
     * it. A job does the work, so a user can see the notification for a short time after the commit. A push that a device
     * has stays there.
     */
    withdrawMentions(comments: LostMentions): Promise<void>
}

/**
 * The most users of one job. So a call to at most this many makes one job, and all of them get the notification or none:
 * the caller can stop between two jobs. The payload of a job has at most 256 KiB, and an id has 29 bytes in it.
 */
const MOST_USERS = 5000

/**
 * The job for the administrators runs no code of a package, so only a server that is busy or has no disk space makes it
 * fail. Its runs go on for more than 3 hours, because nobody hears of the loss of this one.
 */
const ADMINISTRATORS_TRIES = 12

/**
 * A push job holds its place while a push service gives no answer. The server sends to 16 devices at one time in the whole
 * process, which is the `MAX_PUSHES` of 2 jobs, so more jobs would not send faster. The price: the other pushes of the
 * same package then wait behind a crowd with no answer. The limit is of one job name, and the smallest server has 4
 * places for jobs, so two packages with such a crowd can hold all of them.
 */
const PUSH_JOBS_AT_ONCE = 2

/** It makes the deliveries to the owner and each active admin. */
async function deliverToAdministrators(
    call: Call,
    attempt: number,
    db: Db,
    enqueue: (userIds: string[], call: Call) => Promise<void>,
    log: NotifyServer['log']
) {
    try {
        const people = await activeUsers(db, { roles: ['owner', 'admin'] })
        const ids = people.map(({ id }) => id)
        await enqueue(ids, call)
    } catch (error) {
        if (attempt >= ADMINISTRATORS_TRIES) {
            const { type, record = null } = call.request
            const text =
                'the administrators did not get a notification, and core does not try again'
            log.error('notify.administrators', text, { type, package: call.package, record })
        }
        throw error
    }
}

/**
 * Binds the delivery to a package. Call it one time, at the top of the server entry of the package. It defines the jobs
 * `<package>.notify.…`, which have the rights of the package.
 */
export function bindNotifications(server: NotifyServer, pkg: string): Notifications {
    const { jobs, log, newId } = server

    async function enqueueDeliveries(userIds: readonly string[], call: Call) {
        const users = [...new Set(userIds)]
        for (let start = 0; start < users.length; start += MOST_USERS) {
            const some = users.slice(start, start + MOST_USERS)
            const payload: DeliverPayload = { ...call, userIds: some }
            await jobs.enqueue(deliverJob(pkg), payload)
        }
    }

    // The caller can have only the rights of a user, who cannot read who is an administrator. The job has full authority.
    jobs.define<Call>(
        administratorsJob(pkg),
        ({ payload, job, db }) =>
            deliverToAdministrators(payload, job.attempt, db, enqueueDeliveries, log),
        { attempts: ADMINISTRATORS_TRIES }
    )
    jobs.define<DeliverPayload>(
        deliverJob(pkg),
        ({ payload, job, db }) => deliver(payload, job.attempt, db, pkg, server),
        { attempts: DELIVER_RUNS }
    )
    jobs.define<PushPayload>(
        pushJob(pkg),
        ({ payload, job, db }) => sendPushes(payload, job.attempt, db, pkg, server),
        { attempts: PUSH_RUNS, concurrency: PUSH_JOBS_AT_ONCE }
    )
    jobs.define<WithdrawPayload>(withdrawJob(pkg), ({ payload, db }) => withdraw(payload, db))
    jobs.define<WithdrawMentionsPayload>(
        withdrawMentionsJob(pkg),
        ({ payload, job, db }) => withdrawMentions(payload, job.attempt, db, pkg, server),
        { attempts: WITHDRAW_MENTIONS_TRIES }
    )

    addOwnSender(pkg, (userId, request) =>
        enqueueDeliveries([userId], { key: newId(), package: pkg, request, isOwnRequest: true })
    )

    const checkedCall = (request: NotificationRequest, options: NotifyOptions = {}): Call => ({
        key: options.key ?? newId(),
        package: pkg,
        request: checkedRequest(pkg, request),
    })
    const notifyUsers: Notifications['notifyUsers'] = async (userIds, request, options) => {
        await enqueueDeliveries(userIds, checkedCall(request, options))
    }
    return {
        notifyUsers,
        notifyMentions(db, input) {
            const send: SendMention = (userIds, request, comment) => {
                const call = checkedCall(request, { key: mentionKey(comment) })
                return enqueueDeliveries(userIds, { ...call, comment })
            }
            return sendMentions(db, pkg, input, send, log)
        },
        withdrawMentions: comments => enqueueWithdrawMentions(comments, pkg, server),
        async notifyAdministrators(request, options) {
            await jobs.enqueue(administratorsJob(pkg), checkedCall(request, options))
        },
        withdrawNotifications: (record, userIds) => enqueueWithdraw(record, userIds, pkg, server),
    }
}
