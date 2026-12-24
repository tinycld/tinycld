// The transaction of an action: each record that it writes gets the mark of the rule.

import type { Db, Tx, UserDb } from 'ferrobase:server'
import { COLLECTION_OF_SIGN_IN } from '@tinycld/core/server/internal/automation/entries'
import {
    type EngineServer,
    type Mark,
    markWrite,
} from '@tinycld/core/server/internal/automation/on-changes'
import { type Actor, ruleActor } from '@tinycld/core/server/internal/automation/owner'
import type { ActionTx } from '@tinycld/core/server/internal/automation/parts'

export const isConflict = (error: unknown) =>
    error instanceof Error && 'code' in error && error.code === 'conflict'

/**
 * A relation with `onDelete: 'restrict'` stops the delete. Ferrobase gives this the same code as a value of a unique
 * index that another record has, so only the place of the error tells them apart.
 */
export class RecordInUse extends Error {
    readonly code = 'conflict'
    constructor(cause: unknown) {
        super('Another record uses this record, so it cannot be deleted.', { cause })
    }
}

/** `tx` has the rules of the owner of the rule. `kv` is the one of core, because its hook reads the marks. */
function markedTx(tx: UserDb, kv: EngineServer['kv'], mark: Mark, keys: Set<string>): ActionTx {
    const markRecord = async (collection: string, id: string, version: number) => {
        const key = await markWrite(kv, { collection, id, version }, mark)
        // The hook of `users` reads its mark after the commit
        if (collection !== COLLECTION_OF_SIGN_IN) keys.add(key)
    }
    return {
        get: (collection, id) => tx.get(collection, id),
        find: (collection, query) => tx.find(collection, query),
        async create(collection, record) {
            const row = await tx.create(collection, record)
            await markRecord(collection, row.id, row._version)
            return row
        },
        async update(collection, id, set) {
            const row = await tx.update(collection, id, set)
            await markRecord(collection, id, row._version)
            return row
        },
        async delete(collection, id) {
            const row = await tx.get(collection, id)
            try {
                await tx.delete(collection, id)
            } catch (error) {
                throw isConflict(error) ? new RecordInUse(error) : error
            }
            // A delete gives no version, and an older mark has at most the one of the row
            await markRecord(collection, id, (row?._version ?? 0) + 1)
        },
    }
}

interface MarkedWrite {
    /** The database of the package that has the action. */
    db: Db
    owner: Actor
    /** The scope of the rule: it says who may run it. */
    scope: 'personal' | 'org'
    mark: Mark
    server: Pick<EngineServer, 'kv' | 'log'>
}

/**
 * One transaction of an action. `run` gets a `tx` with the rules of the owner, which marks each write, and one with full
 * authority.
 *
 * An action can take some seconds, and its owner can be deleted or lose the role in this time. Ferrobase does not look
 * at the row of a user in `as`. So the transaction reads the owner again: the server has one writer, so no change of
 * the owner comes between this read and the commit.
 *
 * The marks go away after the transaction: the hooks have read them. Ferrobase continues the versions of an id after a
 * delete, so a mark that stays would also count for a record that is made again with the same id. When the server stops
 * before it deletes them, they end by themselves.
 */
export async function markedTransaction<T>(
    { db, owner, scope, mark, server }: MarkedWrite,
    run: (marked: ActionTx, tx: Tx) => Promise<T>
): Promise<T> {
    const keys = new Set<string>()
    const answer = await db.transaction(async tx => {
        const actor = await ruleActor(tx, { scope, owner: owner.id })
        if ('refused' in actor) throw new Error(actor.refused)
        return run(markedTx(tx.as(actor), server.kv, mark, keys), tx)
    })
    try {
        for (const key of keys) await server.kv.delete(key)
    } catch (error) {
        // The write is there, so the action did its work
        server.log.warn('automation.marks', 'the marks of a write stay until they end', {
            ruleId: mark.ruleId,
            error: String(error),
        })
    }
    return answer
}
