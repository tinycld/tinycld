import { type Connection, type FerrobaseCollection, FerrobaseError } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { withStoredRow } from '@tinycld/core/client/internal/lib/stored-row'

type Store = FerrobaseCollection<CollectionHandle>

interface LostRow {
    store: Store
    id: string
}

const lost = new WeakMap<Connection, Map<string, LostRow>>()

/**
 * Puts the row of each lost write in the store as the server has it now. Throws `unknown_outcome` when the server does
 * not tell in time.
 */
export async function readLostRows(connection: Connection): Promise<void> {
    const rows = lost.get(connection) ?? new Map<string, LostRow>()
    await Promise.all(
        [...rows].map(async ([key, row]) => {
            await withStoredRow(row.store, row.id, async () => {})
            // Another write of the row can have lost its answer during the look
            if (rows.get(key) === row) rows.delete(key)
        })
    )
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
    const rows = new Map<string, LostRow>()
    lost.set(connection, rows)
    const { write } = connection
    connection.write = async (ops, options) => {
        try {
            await write(ops, options)
        } catch (error) {
            if (error instanceof FerrobaseError && error.code === 'unknown_outcome') {
                for (const op of ops) {
                    const id = op.op === 'insert' ? String(op.row.id) : op.id
                    const store = storeOf(op.collection)
                    if (store) rows.set(JSON.stringify([op.collection, id]), { store, id })
                }
            }
            throw error
        }
    }
}
