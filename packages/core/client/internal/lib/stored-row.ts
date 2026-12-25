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

const columnOf = (row: object, name: string) => (row as Record<string, string>)[name]

/** The most rows that `withStoredRows` reads. */
const MOST_ROWS = 1000

/**
 * As `withStoredRow`, for the rows of the server whose `column` has `value`: `work` gets them while the store holds them,
 * which a change or a delete of one needs.
 */
export async function withStoredRows<C extends CollectionHandle, T>(
    collection: FerrobaseCollection<C>,
    { column, value }: { column: string; value: string },
    work: (rows: Record<string, unknown>[]) => Promise<T>
): Promise<T> {
    // The column is a name that a form host gives at run time
    const rows = collection as unknown as Collection<Record<string, unknown>, string>
    // A subscription of its own, as above
    const found = createLiveQueryCollection({
        query: q =>
            q
                .from({ row: rows })
                .where(({ row }) => eq(columnOf(row, column), value))
                .orderBy(({ row }) => columnOf(row, 'id'))
                .limit(MOST_ROWS),
    })
    try {
        await answerOf(found.toArrayWhenReady())
        return await work([...found.toArray] as Record<string, unknown>[])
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
