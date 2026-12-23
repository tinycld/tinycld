// Refuses a write that makes a counter larger than its limit. The check is here and not in the hook of the package that
// stores the bytes, because only core can read its own config.
import { hooks, log, type Rec, reject, type Tx } from 'ferrobase:server'
import { eq, isNull } from '@ferrobase/client/filter'
import { limitExceeded } from '@tinycld/core/server/internal/quota/messages'
import { isSumTooLarge, MAX_BYTES } from '@tinycld/core/server/internal/quota/usage'
import { fields } from '../../ferrobase-fields'
import { readStorageLimits } from './limits'

type Counter = Readonly<Rec<'core/storage_usage'>>

const usage = fields['core/storage_usage']

/** The bytes of a user, or of the organization, before the write. */
async function readUsed(user: string | null, db: Tx): Promise<number> {
    try {
        const [sum] = await db.aggregate('core/storage_usage', {
            where: user === null ? isNull(usage.user) : eq(usage.user, user),
            measures: [{ fn: 'sum', field: 'bytes', as: 'used' }],
        })
        return Number(sum?.values.used ?? 0)
    } catch (error) {
        // More than each limit, so the write is refused as over the limit
        if (isSumTooLarge(error)) return MAX_BYTES
        throw error
    }
}

async function check(record: Counter, old: Counter | null, db: Tx): Promise<void> {
    const requested = record.bytes - (old?.bytes ?? 0)
    // A recount corrects the number of bytes that are there: it is no new use
    const isRecount = record.recounted !== (old?.recounted ?? null)
    // A full counter stays the same when bytes are added. A decrease always makes it smaller.
    const isFull = requested === 0 && record.bytes === MAX_BYTES
    if ((requested <= 0 && !isFull) || isRecount) return

    const { perOrg, perUser } = await readStorageLimits(db)
    const limit = record.user === null ? perOrg : perUser
    if (limit === 0) return

    const used = await readUsed(record.user, db)
    if (used + requested <= limit) return

    const amounts = { used, limit, requested }
    log.warn('quota.refused', 'a write over the storage limit', {
        package: record.package,
        user: record.user,
        ...amounts,
    })
    throw reject(
        'storage_full',
        limitExceeded(record.user === null ? 'Organization' : 'User', amounts)
    )
}

hooks.before('core/storage_usage', 'create', ({ record, db }) => check(record, null, db))
hooks.before('core/storage_usage', 'update', ({ record, old, db }) => check(record, old, db))
