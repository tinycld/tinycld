// The job that deletes the mentions of deleted comments, with their notifications.
//
// The job gets the record and not the comments. With a thread or with the record, thousands of comments go in one write,
// and no hook can name them all in its time and memory. So the job looks which of the mentioned comments are gone.

import type { AggregateGroup, Db, Tx } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { type AskIds, idParts, idsOf } from '@tinycld/core/server/internal/notify/bounded-ids'
import { notificationsOf } from '@tinycld/core/server/internal/notify/bounded-reads'
import { groupsOf } from '@tinycld/core/server/internal/notify/groups'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { MENTIONS, mentionKey } from '@tinycld/core/server/internal/notify/mention-rows'
import { notificationId } from '@tinycld/core/server/internal/notify/request'

export interface LostMentions {
    /** The collection of the comments, such as `widgets/comments`. */
    collection: string
    /** The kind of their notifications, as in `notifyMentions`. */
    type: string
    /** The record that has or had the comments, as in `notifyMentions`. */
    target: RecordRef
}

/** Core does not know the names of the collections of a package. */
interface CommentIds {
    aggregate(collection: string, query: object): Promise<AggregateGroup[]>
}

/**
 * Its runs go on for more than 3 hours. After the last one nothing looks for these mentions again, and the notification of
 * a comment that is gone stays.
 */
export const WITHDRAW_MENTIONS_TRIES = 12

export const withdrawMentionsJob = (pkg: string) => `${pkg}.notify.withdraw-mentions`

/** The most values of one `_in`. It also keeps each transaction short. */
const PAGE = 100

export async function enqueueWithdrawMentions(
    { collection, type, target }: LostMentions,
    pkg: string,
    { jobs }: NotifyServer
): Promise<void> {
    const payload: LostMentions = { collection, type, target }
    // One job for a write that deletes many comments of a record
    const key = `${collection}:${type}:${target.collection}:${target.id}`
    await jobs.enqueue(withdrawMentionsJob(pkg), payload, { key })
}

const mentionsAbout =
    (db: Pick<Db, 'aggregate'>, { collection, target }: LostMentions): AskIds =>
    (ranges, query) => {
        const where = {
            target_collection: { _eq: target.collection },
            target_id: { _eq: target.id },
            comment_collection: { _eq: collection },
        }
        return db.aggregate(MENTIONS, { ...query, where: { _and: [where, ...ranges] } })
    }

async function presentComments(db: CommentIds, collection: string, ids: string[]) {
    const ask: AskIds = (_ranges, query) =>
        db.aggregate(collection, { ...query, where: { id: { _in: ids } } })
    return new Set(await idsOf(ask))
}

/**
 * A mention goes away in one transaction with its notification. So a delivery that comes later finds no mention, and
 * writes no row (`deliver.ts`).
 */
async function withdrawPage(
    tx: Tx,
    page: string[],
    { collection, type }: LostMentions,
    pkg: string
): Promise<void> {
    const mentions = await tx.find(MENTIONS, { where: { id: { _in: page } } })
    if (mentions.length === 0) return
    const comments = [...new Set(mentions.map(({ comment_id }) => comment_id))]
    const present = await presentComments(tx as CommentIds, collection, comments)
    const lost = mentions.filter(({ comment_id }) => !present.has(comment_id))
    if (lost.length === 0) return
    const notices = await Promise.all(
        lost.map(({ comment_id, mentioned_user }) =>
            notificationId(pkg, mentionKey({ collection, id: comment_id }), type, mentioned_user)
        )
    )
    // The person can have deleted it, and the delete of a row that is not there fails
    const stored = await idsOf(notificationsOf(tx, { id: { _in: notices } }))
    await tx.batch([
        ...stored.map(id => ({ delete: 'core/notifications', id }) as const),
        ...lost.map(({ id }) => ({ delete: MENTIONS, id }) as const),
    ])
}

async function withdrawLost(
    comments: LostMentions,
    db: Pick<Db, 'transaction' | 'aggregate'>,
    pkg: string
): Promise<void> {
    for await (const found of idParts(mentionsAbout(db, comments))) {
        for (const page of groupsOf(found, PAGE)) {
            await db.transaction(tx => withdrawPage(tx, page, comments, pkg))
        }
    }
}

export async function withdrawMentions(
    comments: LostMentions,
    attempt: number,
    db: Pick<Db, 'transaction' | 'aggregate'>,
    pkg: string,
    { log }: Pick<NotifyServer, 'log'>
): Promise<void> {
    try {
        await withdrawLost(comments, db, pkg)
    } catch (error) {
        if (attempt >= WITHDRAW_MENTIONS_TRIES) {
            const text = 'notifications of deleted comments can stay, and core does not try again'
            log.error('notify.withdraw-mentions', text, { package: pkg, ...comments })
        }
        throw error
    }
}
