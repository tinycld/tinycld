// The transaction of an action: each record that it writes gets the mark of the rule.

import type { Db, Tx, UserDb } from 'ferrobase:server'
import { COLLECTION_OF_SIGN_IN } from '@tinycld/core/server/internal/automation/entries'
import {
    type EngineServer,
    type Mark,
    markWrite,
} from '@tinycld/core/server/internal/automation/on-changes'
import { type Actor, runActor } from '@tinycld/core/server/internal/automation/owner'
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
        // All the arguments go on: a read takes `fields` and `maxBytes`, which a wrapper with a fixed list would drop
        get: tx.get.bind(tx),
        find: tx.find.bind(tx),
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
            // Only the version, which each read gives: the record itself can be large
            const row = await tx.get(collection, id, { fields: ['id'] })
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
    /** The trigger of the run: its package must be open to the owner of a personal rule. */
    triggerRef: string
    mark: Mark
    /**
     * The name of the transaction in the job of the step. Without one, Ferrobase knows it by its place among such calls:
     * when a job that runs again makes other writes, it is a new write there, and its work can be done a second time.
     */
    key: string
    server: Pick<EngineServer, 'kv' | 'log'>
}

/**
 * One transaction of an action. `run` gets a `tx` with the rules of the owner, which marks each write, and one with full
 * authority.
 *
 * An action can take some seconds, so the transaction reads the owner again: see `runActor`.
 *
 * The marks go away after the transaction: the hooks have read them. Ferrobase continues the versions of an id after a
 * delete, so a mark that stays would also count for a record that is made again with the same id. When the server stops
 * before it deletes them, they end by themselves.
 */
export async function markedTransaction<T>(
    { db, owner, scope, triggerRef, mark, key, server }: MarkedWrite,
    run: (marked: ActionTx, tx: Tx) => Promise<T>
): Promise<T> {
    const markKeys = new Set<string>()
    const answer = await db.transaction(
        async tx => {
            const rule = { id: mark.ruleId, scope }
            const actor = await runActor(tx, rule, owner.id, triggerRef)
            if ('refused' in actor) throw new Error(actor.refused)
            const marked = { ...mark, owner: actor.id }
            return run(markedTx(tx.as(actor), server.kv, marked, markKeys), tx)
        },
        { key }
    )
    try {
        for (const markKey of markKeys) await server.kv.delete(markKey)
    } catch (error) {
        // The write is there, so the action did its work
        server.log.warn('automation.marks', 'the marks of a write stay until they end', {
            ruleId: mark.ruleId,
            error: String(error),
        })
    }
    return answer
}
