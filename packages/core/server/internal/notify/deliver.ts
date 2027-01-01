// The job that makes the notifications of a group of users.

import type { Db, Tx } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { idsOf } from '@tinycld/core/server/internal/notify/bounded-ids'
import { notificationsOf } from '@tinycld/core/server/internal/notify/bounded-reads'
import { deliveryGroups, groupsOf, MAX_USERS } from '@tinycld/core/server/internal/notify/groups'
import { LOST_TYPE, type RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { mentionedOf } from '@tinycld/core/server/internal/notify/mention-rows'
import {
    MAX_PUSHES,
    PUSH_WAIT_MS,
    type PushPayload,
    pushJob,
} from '@tinycld/core/server/internal/notify/push'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'
import {
    type NotificationRequest,
    notificationId,
} from '@tinycld/core/server/internal/notify/request'

/** What a call gives to each of its jobs. */
export interface Call {
    /** One key gives a user one notification of a type. */
    key: string
    /** The package of the type. Core tells the administrators about a loss from the jobs of each package. */
    package: string
    request: NotificationRequest
    /** The user asked for it in the app: no push goes out, and the administrators hear nothing of a loss. */
    isOwnRequest?: true
    /** The comment that mentions the users. When it is deleted before the delivery, it has no mentions, and nobody gets a row. */
    comment?: RecordRef
}

export interface DeliverPayload extends Call {
    /** `deliveryGroups` says which of them go to other jobs. */
    userIds: string[]
}

export const deliverJob = (pkg: string) => `${pkg}.notify.deliver`

/** `notifyAdministrators` of the package. */
export const administratorsJob = (pkg: string) => `${pkg}.notify.administrators`

/** The runs that try to deliver. Ferrobase waits 10, 20, 40 and 80 s between them. */
const TRIES = 5

/**
 * The runs after the tries only say what is lost, and the first one that can write it is the last. They ask no `canRead`,
 * so only a server that takes no write makes them fail. They go on for more than an hour.
 */
export const DELIVER_RUNS = TRIES + 5

/** The administrators get one notification for all losses of this time. */
const LOST_WINDOW_MS = 60 * 60 * 1000

interface Person {
    /** Of the notification. */
    id: string
    userId: string
}

const peopleOf = ({ key, package: owner, request, userIds }: DeliverPayload): Promise<Person[]> =>
    Promise.all(
        userIds.map(async userId => ({
            userId,
            id: await notificationId(owner, key, request.type, userId),
        }))
    )

async function stillMentioned(tx: Tx, comment: RecordRef, people: Person[]): Promise<Person[]> {
    const userIds = people.map(({ userId }) => userId)
    const mentioned = await mentionedOf(tx, comment, userIds)
    return people.filter(({ userId }) => mentioned.has(userId))
}

/**
 * Writes the rows of the users who get a new one, and gives the ids of these rows. A lost one has no text and no record,
 * because nobody could say if the user has the access.
 */
async function writeRows(
    tx: Tx,
    people: Person[],
    { package: owner, request, isOwnRequest, comment }: Call,
    log: NotifyServer['log'],
    { isLost = false } = {}
): Promise<string[]> {
    const { type, title, body = null, path = null, record = null, details = null } = request
    const { dataPackage } = request
    const ids = people.map(({ id }) => id)
    // Only the ids: a large row of one user must not stop the others
    const known = new Set(await idsOf(notificationsOf(tx, { id: { _in: ids } })))
    // For the others, the job ran before, or a call with the same key was first
    const unknown = people.filter(({ id }) => !known.has(id))
    if (unknown.length === 0) return []
    const fresh = comment === undefined ? unknown : await stillMentioned(tx, comment, unknown)
    if (fresh.length === 0) return []

    const userIds = fresh.map(({ userId }) => userId)
    const question = { type, userIds, record, asksRecord: !isLost, dataPackage }
    const decisions = await decideFor(tx, owner, question)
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
    const content = isLost
        ? { title: '', push_state: 'not_delivered' as const }
        : {
              title,
              body,
              path,
              record_collection: record?.collection ?? null,
              record_id: record?.id ?? null,
              details,
              push_state: isOwnRequest ? null : ('waiting' as const),
          }
    await tx.batch(
        delivered.map(({ id, userId }) => ({
            create: 'core/notifications',
            record: {
                id,
                user: userId,
                type,
                package: owner,
                ...content,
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
    payload: DeliverPayload,
    attempt: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<void> {
    const { jobs, log } = server
    const { userIds } = payload
    if (attempt > TRIES) return reportLoss(payload, db, pkg, server)
    const groups = deliveryGroups(userIds, attempt)
    if (groups.length > 1) {
        const split = async () => {
            for (const group of groups) {
                await jobs.enqueue(deliverJob(pkg), { ...payload, userIds: group })
            }
        }
        await db.transaction(split, { key: 'notify-deliver-split' })
        return
    }
    const people = await peopleOf(payload)
    // The question about the access is in the transaction. A user who loses the access before it gets no row, and one who
    // loses it later has a row that `withdrawNotifications` finds.
    await db.transaction(
        async tx => {
            const ids = await writeRows(tx, people, payload, log)
            if (payload.isOwnRequest) return
            const until = Date.now() + PUSH_WAIT_MS
            for (const group of groupsOf(ids, MAX_PUSHES)) {
                const { dataPackage } = payload.request
                const push: PushPayload = {
                    ids: group,
                    until,
                    ...(dataPackage !== undefined && { dataPackage }),
                }
                await jobs.enqueue(pushJob(pkg), push)
            }
        },
        { key: 'notify-deliver-rows' }
    )
}

/** Each user gets a row that says so, and the administrators get one notification for all losses of an hour. */
async function reportLoss(
    payload: DeliverPayload,
    db: Db,
    pkg: string,
    { jobs, log }: NotifyServer
): Promise<void> {
    const { type, record = null } = payload.request
    const ids = { type, package: payload.package, record_collection: record?.collection ?? null }
    const details = { ...ids, record_id: record?.id ?? null }
    const notice: Call = {
        key: `lost:${Math.floor(Date.now() / LOST_WINDOW_MS)}`,
        package: 'core',
        request: {
            type: LOST_TYPE,
            title: 'Some notifications were not delivered',
            body: 'Their users see an empty notification. The log of the server has the types and the ids.',
            details,
        },
    }
    // More than one group when the job could not even make its groups. The transaction needs no key (G130): the groups come
    // from the payload, so each run makes the same ones in the same order
    for (const group of groupsOf(await peopleOf(payload), MAX_USERS)) {
        const lost = await db.transaction(async tx => {
            const written = await writeRows(tx, group, payload, log, { isLost: true })
            // A loss of this notice itself makes no other one. And a user must not make one with a record that breaks
            // `canRead`
            if (written.length > 0 && type !== LOST_TYPE && !payload.isOwnRequest) {
                await jobs.enqueue(administratorsJob(pkg), notice, { key: notice.key })
            }
            return written
        })
        const users = group.filter(({ id }) => lost.includes(id)).map(({ userId }) => userId)
        if (users.length === 0) continue
        const text = 'these users did not get a notification, and core does not try again'
        log.error('notify.deliver', text, { ...details, users })
    }
}
