import { type FerrobaseCollection, FerrobaseError } from '@ferrobase/client'
import type { CollectionHandle } from '@ferrobase/client/schema'
import { type Collection, createLiveQueryCollection, eq } from '@tanstack/db'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'

export const LOOK_MS = 15_000

/**
 * Asks the server for the row, and runs `work` while the store holds it, which a change needs. False when the server does
 * not have the row.
 */
export async function withStoredRow<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    id: string,
    work: () => Promise<void>
): Promise<boolean> {
    // TypeScript cannot see the fields of a row of the generic `C`, but each row has an id
    const rows = collection as unknown as Collection<{ id: string }, string>
    // With an order and a limit, it is a subscription of its own. A query of the screen for the same id would share its
    // answer, which can be older than the record
    const found = createLiveQueryCollection({
        query: q =>
            q
                .from({ row: rows })
                .where(({ row }) => eq(row.id, id))
                .orderBy(({ row }) => row.id)
                .limit(1),
    })
    try {
        await answerOf(found.toArrayWhenReady())
        if (!collection.has(id)) return false
        await work()
        return true
    } finally {
        await found.cleanup()
    }
}

/**
 * Asks the server for the rows that have `value` in `column`, and runs `work` with them while the store holds them, which
 * a change and a removal need.
 */
export async function withStoredRows<C extends CollectionHandle>(
    collection: FerrobaseCollection<C>,
    column: string,
    value: string,
    work: (found: Record<string, unknown>[]) => Promise<void>
): Promise<void> {
    // The type of the column is not known here, and its name is a field of each row
    const rows = collection as unknown as Collection<{ id: string; parent: string }, string>
    // With an order, it is a subscription of its own, for the reason of `withStoredRow`
    const found = createLiveQueryCollection({
        query: q =>
            q
                .from({ row: rows })
                .where(({ row }) => eq(row[column as 'parent'], value))
                .orderBy(({ row }) => row.id),
    })
    try {
        await answerOf(found.toArrayWhenReady())
        await work([...found.toArray] as unknown as Record<string, unknown>[])
    } finally {
        await found.cleanup()
    }
}

/** With no answer, nobody knows more than after the lost save, also when this request itself did not go out. */
async function answerOf(load: Promise<unknown>): Promise<void> {
    const limit = {
        ms: LOOK_MS,
        signal: new AbortController().signal,
        errorAtLimit: () => new Error('the server did not tell in time if it has the record'),
    }
    try {
        await withTimeLimit(limit, () => load)
    } catch (cause) {
        const error = new FerrobaseError('unknown_outcome', 'the record can be stored')
        error.cause = cause
        throw error
    }
}
