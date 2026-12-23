// One sum for the check of a write and for the headroom that the client gets, so the two cannot differ.
import type { AggregateDb } from 'ferrobase:server'
import { eq, isNull } from '@ferrobase/client/filter'
import { isSumTooLarge, MAX_BYTES } from '@tinycld/core/server/internal/quota/usage'
import { fields } from '../../ferrobase-fields'

const usage = fields['core/storage_usage']

/** The stored bytes of a user, or with null of the organization. `db` needs full authority. */
export async function readUsed(user: string | null, db: AggregateDb): Promise<number> {
    try {
        const [sum] = await db.aggregate('core/storage_usage', {
            where: user === null ? isNull(usage.user) : eq(usage.user, user),
            measures: [{ fn: 'sum', field: 'bytes', as: 'used' }],
        })
        return Number(sum?.values.used ?? 0)
    } catch (error) {
        // More than each limit: a write is refused as over the limit, and there is no free space
        if (isSumTooLarge(error)) return MAX_BYTES
        throw error
    }
}
