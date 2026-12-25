import {
    type Connection,
    type FerrobaseCollection,
    FerrobaseError,
    type Row,
    type WriteOp,
} from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { withStoredRow } from '@tinycld/core/client/internal/lib/stored-row'
import type { Outcome } from '@tinycld/core/shared/internal/lib/forms/live-draft'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'

type Store = FerrobaseCollection<CollectionHandle>

/** One row of a write with no answer. */
export interface LostRow {
    store: Store
    id: string
    op: WriteOp
    /** The row of the server before the write, as far as the store had it. */
    before: Row | undefined
}

/** By the error that the caller gets, so that a form knows only the rows of its own save. */
const lost = new WeakMap<object, readonly LostRow[]>()

/** The rows of the write that ended with `error`. None for an error that is not from a write to a store. */
export const lostRowsOf = (error: unknown): readonly LostRow[] =>
    (error instanceof FerrobaseError && lost.get(error)) || []

/** Without the changes that the page itself shows before their answer. */
const storedIn = (store: Store, id: string) => store.base.get(id) as Row | undefined

function outcomeOf({ op, before }: LostRow, now: Row | undefined): Outcome {
    if (op.op === 'insert') return now ? 'taken' : 'notTaken'
    if (op.op === 'delete') return now ? 'notTaken' : 'taken'
    if (!now) return 'changed'
    if (before?._version === now._version) return 'notTaken'
    const isTaken = Object.entries(op.set).every(([key, value]) => sameValue(now[key], value))
    return isTaken ? 'taken' : 'changed'
}

/**
 * Puts the rows in their stores as the server has them now, and gives `work` what became of the write of each one. The
 * stores hold the rows until `work` ends: a new row that no query of the page has yet goes out of its store after that.
 * Throws `unknown_outcome` when the server does not tell in time.
 */
export async function readLostRows<T>(
    rows: readonly LostRow[],
    work: (outcomes: ReadonlyMap<LostRow, Outcome>) => Promise<T>
): Promise<T> {
    let release = () => {}
    const isDone = new Promise<void>(resolve => {
        release = resolve
    })
    const look = (row: LostRow) =>
        new Promise<readonly [LostRow, Outcome]>((resolve, reject) => {
            const tell = () => resolve([row, outcomeOf(row, storedIn(row.store, row.id))])
            const hold = () => {
                tell()
                return isDone
            }
            withStoredRow(row.store, row.id, hold).then(tell, reject)
        })
    try {
        return await work(new Map(await Promise.all(rows.map(look))))
    } finally {
        release()
    }
}

/**
 * Remembers the rows of each write that ends with `unknown_outcome`. The store took the write back, but the server can
 * have it: an update that is equal to the old row then sends nothing, and the server keeps the lost value.
 *
 * `storeOf` gives the store of an address (`<package>/<collection>`).
 */
export function watchLostWrites(
    connection: Connection,
    storeOf: (address: string) => Store | undefined
): void {
    const { write } = connection
    const rowOf = (op: WriteOp): LostRow[] => {
        const id = op.op === 'insert' ? String(op.row.id) : op.id
        const store = storeOf(op.collection)
        return store ? [{ store, id, op, before: storedIn(store, id) }] : []
    }
    connection.write = async (ops, options) => {
        const rows = ops.flatMap(rowOf)
        try {
            await write(ops, options)
        } catch (error) {
            if (error instanceof FerrobaseError && error.code === 'unknown_outcome')
                lost.set(error, rows)
            throw error
        }
    }
}
