// The job that deletes the notifications about a record.

import type { Db, Where } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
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
    db: Pick<Db, 'transaction'>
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
 * Each page is a transaction of its own, so another write waits for one page at most. The read is in it: the delete of a
 * row that another write removed in the meantime would make the job fail.
 */
export async function deleteNotifications(
    where: Where<'core/notifications'>,
    db: Pick<Db, 'transaction'>
): Promise<void> {
    const deletePage = () =>
        db.transaction(async tx => {
            const rows = await tx.find('core/notifications', { where, limit: PAGE })
            if (rows.length === 0) return 0
            await tx.batch(rows.map(({ id }) => ({ delete: 'core/notifications', id })))
            return rows.length
        })
    while ((await deletePage()) === PAGE);
}
