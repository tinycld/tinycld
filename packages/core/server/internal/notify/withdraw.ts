import type { UserDb } from 'ferrobase:server'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'

/** The most operations of one batch, and the most values of one `_in`. */
const PAGE = 100

/**
 * Deletes the notifications about a record: those of the users, or all of them when the record is gone. Call it in the
 * transaction that deletes the record or takes the access away. `db` needs full authority.
 */
export async function withdrawNotifications(
    db: Pick<UserDb, 'find' | 'batch'>,
    record: RecordRef,
    userIds?: readonly string[]
): Promise<void> {
    const ofRecord = {
        record_collection: { _eq: record.collection },
        record_id: { _eq: record.id },
    }
    const remove = async (where: object) => {
        for (;;) {
            const rows = await db.find('core/notifications', {
                where: { ...ofRecord, ...where },
                limit: PAGE,
            })
            if (rows.length === 0) return
            await db.batch(rows.map(({ id }) => ({ delete: 'core/notifications', id })))
            if (rows.length < PAGE) return
        }
    }
    if (userIds === undefined) return remove({})
    for (let start = 0; start < userIds.length; start += PAGE) {
        await remove({ user: { _in: userIds.slice(start, start + PAGE) } })
    }
}
