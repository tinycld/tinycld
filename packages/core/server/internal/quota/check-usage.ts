// Refuses a write that makes a counter larger than its limit. The check is here and not in the hook of the package that
// stores the bytes, because only core can read its own config.
import { hooks, log, type Rec, reject, type Tx } from 'ferrobase:server'
import { eq, isNull } from '@ferrobase/client/filter'
import { limitExceeded } from '@tinycld/core/server/internal/quota/messages'
import { fields } from '../../ferrobase-fields'
import { readStorageLimits } from './limits'

type Counter = Readonly<Rec<'core/storage_usage'>>

const usage = fields['core/storage_usage']

async function check(record: Counter, old: Counter | null, db: Tx): Promise<void> {
    const requested = record.bytes - (old?.bytes ?? 0)
    // A recount corrects the number of bytes that are there: it is no new use
    const isRecount = record.recounted !== (old?.recounted ?? null)
    if (requested <= 0 || isRecount) return

    const { perOrg, perUser } = await readStorageLimits(db)
    const limit = record.user === null ? perOrg : perUser
    if (limit === 0) return

    // The row is not written yet, so the sum has its old value
    const [sum] = await db.aggregate('core/storage_usage', {
        where: record.user === null ? isNull(usage.user) : eq(usage.user, record.user),
        measures: [{ fn: 'sum', field: 'bytes', as: 'used' }],
    })
    const used = Number(sum?.values.used ?? 0)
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
