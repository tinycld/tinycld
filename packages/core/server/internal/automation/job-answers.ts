// What an attempt of a job leaves for the attempts after it. Ferrobase keeps the answer of each transaction with a key
// for the attempts of the same job, also when the server ended the attempt later.

import type { Db } from 'ferrobase:server'

/** The answer that an earlier attempt stored with this key, or null. An `answer` can be null itself. */
export async function storedAnswer<T>(db: Db, key: string): Promise<{ answer: T } | null> {
    let isFree = false
    // With a stored answer, the function does not run. Its error undoes the transaction, so the key stays free.
    const look = async (): Promise<T> => {
        isFree = true
        throw new Error('no answer yet')
    }
    try {
        return { answer: await db.transaction(look, { key }) }
    } catch (error) {
        if (isFree) return null
        // The refusal of a hook is stored as the answer too, and that transaction wrote nothing
        if (error instanceof Error && 'code' in error && error.code === 'rejected') return null
        throw error
    }
}

/** Stores an answer for the next attempts. The first one with this key stays. */
export const storeAnswer = <T>(db: Db, key: string, answer: T) =>
    db.transaction(async () => answer, { key })
