// An interim (G153 in `FERROBASE-GAPS.md`): it can go when the client of Ferrobase does this itself. After a write of a token that failed, or that
// still runs, the client reads the store again and gets the old token. The server permits one second use of a token in a
// short time, and then ends the session. So a read gives the last value that was asked for until the store has it, also
// null after a sign-out.
//
// No order, no wait and no new write: the client has those. When an older value lands after a newer one, the client
// writes the newest value again.

import type { TokenStorage } from '@ferrobase/client/auth'

interface Unsaved {
    /** A new object for each call of `set`, so that two writes of one value are not the same. */
    latest: { value: string | null }
    running: number
    isStored: boolean
}

export function keepUnsavedValues(store: TokenStorage): TokenStorage {
    // A key leaves when the store has its last value, so no token stays in memory longer than necessary
    const unsaved = new Map<string, Unsaved>()

    return {
        get: async key => {
            const entry = unsaved.get(key)
            return entry ? entry.latest.value : store.get(key)
        },
        set: async (key, value) => {
            const write = { value }
            const entry = unsaved.get(key) ?? { latest: write, running: 0, isStored: false }
            entry.latest = write
            entry.running += 1
            entry.isStored = false
            unsaved.set(key, entry)
            try {
                await store.set(key, value)
                // An older value that lands now takes the place of the last one in the store
                entry.isStored = entry.latest === write
            } finally {
                entry.running -= 1
                if (entry.isStored && entry.running === 0) unsaved.delete(key)
            }
        },
    }
}
