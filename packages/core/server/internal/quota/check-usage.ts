// Refuses a write that makes a counter larger than its limit. The check is here and not in the hook of the package that
// stores the bytes, because only core can read its own config.
import { hooks, log, type Rec, reject, type Tx } from 'ferrobase:server'
import { limitExceeded } from '@tinycld/core/server/internal/quota/messages'
import { MAX_BYTES } from '@tinycld/core/server/internal/quota/usage'
import { orgStorageLimit, readUserStorageLimit } from './limits'
import { readUsed } from './used'

type Counter = Readonly<Rec<'core/storage_usage'>>

async function check(record: Counter, old: Counter | null, db: Tx): Promise<void> {
    const requested = record.bytes - (old?.bytes ?? 0)
    // A recount corrects the number of bytes that are there: it is no new use
    const isRecount = record.recounted !== (old?.recounted ?? null)
    // A full counter stays the same when bytes are added. A decrease always makes it smaller.
    const isFull = requested === 0 && record.bytes === MAX_BYTES
    if ((requested <= 0 && !isFull) || isRecount) return

    // Each read takes time of the hook, which has 100 ms, and the limit of the organization needs none
    const limit = record.user === null ? orgStorageLimit() : await readUserStorageLimit(db)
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
