// The transaction of an action: each record that it writes gets the mark of the rule.

import type { UserDb } from 'ferrobase:server'
import {
    type EngineServer,
    type Mark,
    markWrite,
} from '@tinycld/core/server/internal/automation/on-changes'
import type { ActionTx } from '@tinycld/core/server/internal/automation/parts'

/** `tx` has the rules of the owner of the rule. `kv` is the one of core, because its hook reads the marks. */
export function markedTx(tx: UserDb, kv: EngineServer['kv'], mark: Mark): ActionTx {
    return {
        get: (collection, id) => tx.get(collection, id),
        find: (collection, query) => tx.find(collection, query),
        async create(collection, record) {
            const row = await tx.create(collection, record)
            await markWrite(kv, { collection, id: row.id, version: row._version }, mark)
            return row
        },
        async update(collection, id, set) {
            const row = await tx.update(collection, id, set)
            await markWrite(kv, { collection, id, version: row._version }, mark)
            return row
        },
        async delete(collection, id) {
            const row = await tx.get(collection, id)
            await tx.delete(collection, id)
            // A delete gives no version, and an older mark has at most the one of the row
            const version = (row?._version ?? 0) + 1
            await markWrite(kv, { collection, id, version }, mark)
        },
    }
}
