// The job that deletes the mentions of deleted comments, with their notifications.
//
// The job gets the record and not the comments. With a thread or with the record, thousands of comments go in one write,
// and no hook can name them all in its time and memory. So the job looks which of the mentioned comments are gone.
//
// Once each day it does this for the full collection. Some deletes start no job: the record of the comments can go with
// another one, whose package does not know the comments, and no `before` hook runs for it.

import type { AggregateGroup, Db, Rec, Tx } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { type AskIds, idsOf, keysOfRows } from '@tinycld/core/server/internal/notify/bounded-ids'
import { notificationsOf } from '@tinycld/core/server/internal/notify/bounded-reads'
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

/** With no `target`, for all records. */
export interface WithdrawMentionsPayload extends Omit<LostMentions, 'target'> {
    target?: RecordRef
    /** The mentions up to this id are done. */
    after?: string
}

type Mention = Pick<Rec<typeof MENTIONS>, 'id' | 'comment_id' | 'mentioned_user'>
type JobDb = Pick<Db, 'transaction' | 'aggregate' | 'find'>

/** Core does not know the names of the collections of a package. */
interface CommentIds {
    aggregate(collection: string, query: object): Promise<AggregateGroup[]>
}

/** Its runs go on for more than 3 hours. After the last one, the mentions wait for the check of the next day. */
export const WITHDRAW_MENTIONS_TRIES = 12

export const withdrawMentionsJob = (pkg: string) => `${pkg}.notify.withdraw-mentions`

/** The most values of one `_in`. It also keeps each transaction short. */
const PAGE = 100
/** Half of the 10 s that one run has. */
const RUN_BUDGET_MS = 5000

const keyOfLost = keysOfRows('lost-mentions')

export async function enqueueWithdrawMentions(
    { collection, type, target }: LostMentions,
    pkg: string,
    { jobs }: NotifyServer
): Promise<void> {
    const payload: WithdrawMentionsPayload = { collection, type, target }
    // One job for a write that deletes many comments of a record
    const key = `${collection}:${type}:${target.collection}:${target.id}`
    await jobs.enqueue(withdrawMentionsJob(pkg), payload, { key })
}

/** A row has only ids, so a page is small. */
const mentionsAfter = (
    db: JobDb,
    { collection, target }: WithdrawMentionsPayload,
    after: string
): Promise<Mention[]> =>
    db.find(MENTIONS, {
        where: {
            comment_collection: { _eq: collection },
            ...(target && {
                target_collection: { _eq: target.collection },
                target_id: { _eq: target.id },
            }),
            id: { _gt: after },
        },
        orderBy: [{ field: 'id', direction: 'asc' }],
        fields: ['comment_id', 'mentioned_user'],
        limit: PAGE,
    })

/** Those whose comment is gone. It reads only the ids of the comments, because their texts can be long. */
async function lostOf(db: CommentIds, collection: string, mentions: Mention[]): Promise<Mention[]> {
    if (mentions.length === 0) return []
    const ids = [...new Set(mentions.map(({ comment_id }) => comment_id))]
    const ask: AskIds = (_ranges, query) =>
        db.aggregate(collection, { ...query, where: { id: { _in: ids } } })
    const present = new Set(await idsOf(ask))
    return mentions.filter(({ comment_id }) => !present.has(comment_id))
}

/**
 * A mention goes away in one transaction with its notification. So a delivery that comes later finds no mention, and
 * writes no row (`deliver.ts`).
 */
async function deleteLost(
    tx: Tx,
    found: Mention[],
    { collection, type }: WithdrawMentionsPayload,
    pkg: string
): Promise<number> {
    const where = { id: { _in: found.map(({ id }) => id) } }
    const still = await tx.find(MENTIONS, {
        where,
        fields: ['comment_id', 'mentioned_user'],
        // `found` is one page
        limit: PAGE,
    })
    const lost = await lostOf(tx as CommentIds, collection, still)
    if (lost.length === 0) return 0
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
    return lost.length
}

/** The place where the run stopped, or null at the end. */
async function withdrawInTime(
    payload: WithdrawMentionsPayload,
    attempt: number,
    db: JobDb,
    pkg: string
): Promise<string | null> {
    const end = Date.now() + RUN_BUDGET_MS
    let after = payload.after ?? ''
    while (Date.now() < end) {
        const mentions = await mentionsAfter(db, payload, after)
        const lost = await lostOf(db as CommentIds, payload.collection, mentions)
        if (lost.length > 0) {
            // With the attempt: the transaction keeps the mention of a comment that is back, and that comment can go again
            // before the next attempt, which then has the same ids and must look again
            const ids = lost.map(({ id }) => id)
            const key = await keyOfLost(ids, attempt)
            await db.transaction(tx => deleteLost(tx, lost, payload, pkg), { key })
        }
        if (mentions.length < PAGE) return null
        after = mentions[mentions.length - 1].id
    }
    return after
}

export async function withdrawMentions(
    payload: WithdrawMentionsPayload,
    attempt: number,
    db: JobDb,
    pkg: string,
    { jobs, log }: Pick<NotifyServer, 'jobs' | 'log'>
): Promise<void> {
    try {
        const after = await withdrawInTime(payload, attempt, db, pkg)
        if (after === null) return
        const { collection, type, target } = payload
        // With the place in it: a run that waits at another place must not swallow this one
        const key = `${collection}:${type}:${target?.collection}:${target?.id}:${after}`
        await jobs.enqueue(withdrawMentionsJob(pkg), { ...payload, after }, { key })
    } catch (error) {
        if (attempt >= WITHDRAW_MENTIONS_TRIES) {
            const text = 'notifications of deleted comments stay until the next daily check'
            log.error('notify.withdraw-mentions', text, { package: pkg, ...payload })
        }
        throw error
    }
}
