// The job that deletes the notifications about a record.

import type { Db } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { idParts, idsOf } from '@tinycld/core/server/internal/notify/bounded-ids'
import {
    type NotificationFilter,
    notificationsOf,
} from '@tinycld/core/server/internal/notify/bounded-reads'
import { groupsOf } from '@tinycld/core/server/internal/notify/groups'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'

export interface WithdrawPayload {
    record: RecordRef
    /** At most `PAGE`. Null for the notifications of all users. */
    userIds: string[] | null
    /** A user can get the access again before the job runs. The notifications after this time are of the new access. */
    until: number
}

export const withdrawJob = (pkg: string) => `${pkg}.notify.withdraw`

/** The most values of one `_in`. A batch has no limit, but a page keeps each transaction short. */
const PAGE = 100

/** Makes the jobs. With many rows, the work itself would pass the limit of the hook of the caller at each attempt. */
export async function enqueueWithdraw(
    { collection, id }: RecordRef,
    userIds: readonly string[] | undefined,
    pkg: string,
    { jobs }: NotifyServer
): Promise<void> {
    const enqueue = async (users: string[] | null) => {
        const payload: WithdrawPayload = { record: { collection, id }, userIds: users, until }
        await jobs.enqueue(withdrawJob(pkg), payload)
    }
    const until = Date.now()
    if (userIds === undefined) return enqueue(null)
    for (let start = 0; start < userIds.length; start += PAGE) {
        await enqueue(userIds.slice(start, start + PAGE))
    }
}

/** A clock that goes back leaves a row here. */
export async function withdraw(
    { record, userIds, until }: WithdrawPayload,
    db: Pick<Db, 'transaction' | 'aggregate'>
): Promise<void> {
    const where = {
        record_collection: { _eq: record.collection },
        record_id: { _eq: record.id },
        created_at: { _lte: until },
        ...(userIds !== null && { user: { _in: userIds } }),
    }
    await deleteNotifications(where, db)
}

/**
 * It reads only ids, because one large row would keep the notifications of all the others (`bounded-ids.ts`).
 *
 * Each page is a transaction of its own, so another write waits for one page at most. The page reads its ids again in it:
 * the delete of a row that another write removed in the meantime would make the job fail.
 */
export async function deleteNotifications(
    where: NotificationFilter,
    db: Pick<Db, 'transaction' | 'aggregate'>
): Promise<void> {
    // A run again finds other rows. With no key, Ferrobase would skip its first transactions, because the earlier run made
    // as many. The first and the last id are sufficient: the transaction removes all rows of its page, so no later run makes
    // the same key. With a condition in the transaction, the key must be a hash of all ids
    const deletePage = (page: string[]) =>
        db.transaction(
            async tx => {
                const ids = await idsOf(notificationsOf(tx, { id: { _in: page } }))
                if (ids.length === 0) return
                await tx.batch(ids.map(id => ({ delete: 'core/notifications', id })))
            },
            { key: `gone-${page[0]}-${page[page.length - 1]}` }
        )
    for await (const ids of idParts(notificationsOf(db, where))) {
        for (const page of groupsOf(ids, PAGE)) await deletePage(page)
    }
}
