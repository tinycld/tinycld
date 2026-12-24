// The job that deletes the mentions of deleted comments, with their notifications.

import type { AggregateDb, Db, Tx } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { type AskIds, idParts, idsOf } from '@tinycld/core/server/internal/notify/bounded-ids'
import { notificationsOf } from '@tinycld/core/server/internal/notify/bounded-reads'
import { groupsOf } from '@tinycld/core/server/internal/notify/groups'
import { MENTIONS, mentionKey } from '@tinycld/core/server/internal/notify/mention-rows'
import { notificationId } from '@tinycld/core/server/internal/notify/request'

/** The deleted comments of one collection. */
export interface DeletedComments {
    collection: string
    /** The kind of their notifications, as in `notifyMentions`. */
    type: string
    ids: readonly string[]
}

export const withdrawMentionsJob = (pkg: string) => `${pkg}.notify.withdraw-mentions`

/** The payload of a job has at most 256 KiB, and an id has 29 bytes in it. */
const MOST_COMMENTS = 5000
/** The most values of one `_in`. It also keeps each transaction short. */
const PAGE = 100

export async function enqueueWithdrawMentions(
    { ids, ...comments }: DeletedComments,
    pkg: string,
    { jobs }: NotifyServer
): Promise<void> {
    for (const some of groupsOf(ids, MOST_COMMENTS)) {
        const payload: DeletedComments = { ...comments, ids: some }
        await jobs.enqueue(withdrawMentionsJob(pkg), payload)
    }
}

const mentionsOf =
    (db: Pick<AggregateDb, 'aggregate'>, collection: string, comments: string[]): AskIds =>
    (ranges, query) => {
        const where = { comment_collection: { _eq: collection }, comment_id: { _in: comments } }
        return db.aggregate(MENTIONS, { ...query, where: { _and: [where, ...ranges] } })
    }

/**
 * A mention goes away in one transaction with its notification. So a delivery that comes later finds no mention, and
 * writes no row (`deliver.ts`).
 */
async function withdrawPage(tx: Tx, page: string[], type: string, pkg: string): Promise<void> {
    const mentions = await tx.find(MENTIONS, { where: { id: { _in: page } } })
    if (mentions.length === 0) return
    const notices = await Promise.all(
        mentions.map(({ comment_collection, comment_id, mentioned_user }) => {
            const key = mentionKey({ collection: comment_collection, id: comment_id })
            return notificationId(pkg, key, type, mentioned_user)
        })
    )
    // The person can have deleted it, and the delete of a row that is not there fails
    const stored = await idsOf(notificationsOf(tx, { id: { _in: notices } }))
    await tx.batch([
        ...stored.map(id => ({ delete: 'core/notifications', id }) as const),
        ...mentions.map(({ id }) => ({ delete: MENTIONS, id }) as const),
    ])
}

export async function withdrawMentions(
    { collection, type, ids }: DeletedComments,
    db: Pick<Db, 'transaction' | 'aggregate'>,
    pkg: string
): Promise<void> {
    for (const comments of groupsOf(ids, PAGE)) {
        for await (const found of idParts(mentionsOf(db, collection, comments))) {
            for (const page of groupsOf(found, PAGE)) {
                await db.transaction(tx => withdrawPage(tx, page, type, pkg))
            }
        }
    }
}
