import { type FerrobaseCollection, FerrobaseError, newId } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { type Collection, createLiveQueryCollection, eq, type Transaction } from '@tanstack/db'
import { saved } from '@tinycld/core/client/internal/lib/refusals'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import { useState } from 'react'

/**
 * The id of the record that a form makes: the same one for each try to save it, because the answer of a save can get
 * lost, and a second id would make a second record. Give it to `saveNewRecord`.
 *
 * It lasts as long as the component. Give the form a new `key` at each open. A form that stays open for the next record
 * calls `renew` after each save that succeeds: without it, the next save changes the record before it.
 */
export function useNewRecordId() {
    const [id, setId] = useState<string>(() => newId())
    return { id, renew: () => setId(newId()) }
}

export const ARRIVAL_MS = 15_000

interface NewRecordWrites {
    /** Inserts the record with the id. With other rows that belong to it, give an `atomic`. */
    insert: () => Transaction
    /** Writes the values of the form to the record, which the server has already. */
    change: () => Transaction
}

const isRefusal = () => false

/**
 * Saves the record of a create form, also a second time after a save whose answer got lost (`unknown_outcome`). When the
 * server has the record already, this changes it, so there is one record, with the newest values.
 *
 *     const { id } = useNewRecordId()
 *     const create = useMutation({
 *         mutationFn: ({ name }: Values) =>
 *             saveNewRecord(parts, id, {
 *                 insert: () => parts.insert({ id, name }),
 *                 change: () => parts.update(id, draft => void (draft.name = name)),
 *             }),
 *     })
 */
export async function saveNewRecord<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string,
    { insert, change }: NewRecordWrites
): Promise<void> {
    if (collection.has(id)) return saved(change(), isRefusal)
    try {
        await saved(insert(), isRefusal)
    } catch (error) {
        // With a field, the value of that field is taken, and not the id
        const isConflict = error instanceof FerrobaseError && error.code === 'conflict'
        if (!isConflict || error.field !== undefined) throw error
        await withStoredRow(collection, id, error, () => saved(change(), isRefusal))
    }
}

/** Runs `work` while the store holds the row, which a change needs. Without the row, it rejects with `conflict`. */
async function withStoredRow<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string,
    conflict: FerrobaseError,
    work: () => Promise<void>
): Promise<void> {
    // TypeScript cannot see the fields of a row of the generic `C`, but each row has an id
    const rows = collection as unknown as Collection<{ id: string }, string>
    const found = createLiveQueryCollection({
        query: q => q.from({ row: rows }).where(({ row }) => eq(row.id, id)),
    })
    // Not only the load: with a slow connection, the row of an earlier subscription can come after it
    const arrival = new Promise<void>(resolve => {
        const look = () => {
            // The change needs the row in this collection, and not only in the query
            if (collection.has(id)) resolve()
        }
        found.subscribeChanges(look, { includeInitialState: true })
    })
    const limit = {
        ms: ARRIVAL_MS,
        signal: new AbortController().signal,
        errorAtLimit: () => conflict,
    }
    try {
        await withTimeLimit(limit, () => arrival)
        await work()
    } finally {
        await found.cleanup()
    }
}
