import { STORAGE_TIMEOUT_MS, type TokenStorage } from '@ferrobase/client/auth'

interface Entry {
    /** The value of the last write, or null when it removed the key. */
    value: string | null
    isStored: boolean
    /** The writes of the key that have not ended, of any age. */
    running: number
}

/** The store as one `Auth` sees it. */
export interface StoreHandle {
    storage: TokenStorage
    /**
     * Another `Auth` takes the place of the one with this handle, so its later writes do nothing. Ferrobase also repairs
     * a write that lands late: the replaced `Auth` would then write its own last token over the one of the new `Auth`, or
     * over a sign-out.
     */
    retire: () => void
}

export interface LatestWrites {
    /** A handle for one `Auth`. */
    open: () => StoreHandle
}

/** Resolves when the read ends, also with a failure, and at the latest at its time limit. */
function endOf(read: Promise<unknown>): Promise<void> {
    return new Promise(resolve => {
        const timer = setTimeout(resolve, STORAGE_TIMEOUT_MS)
        const ended = () => {
            clearTimeout(timer)
            resolve()
        }
        read.then(ended, ended)
    })
}

/**
 * `store`, in which the last write of a key always wins. A key store can end a write late, after the caller gave up
 * waiting and another `Auth` wrote the same key. The last value is then written again, so an old token never stays. Until
 * the store has the last value, a read gives that value and not the one of the store.
 *
 * A write of a key starts after the reads of it that run (G141). The key store of Android removes the key of an item
 * with the item, so a read that still decrypts it fails: at a sign-out, the server then gets no token and keeps the
 * session. A read that passed the time limit of Ferrobase holds no write back: nothing waits for its answer.
 *
 * The app has one for the whole process: two would not know the writes of each other.
 */
export function latestWrites(store: TokenStorage): LatestWrites {
    // An entry goes when the store has its value and no write can change that, so no token stays in memory here
    const entries = new Map<string, Entry>()
    /** For each key, the ends of the reads of the store that run. */
    const reading = new Map<string, Set<Promise<void>>>()

    function read(key: string): Promise<string | null> {
        const work = store.get(key)
        const reads = reading.get(key) ?? new Set<Promise<void>>()
        reading.set(key, reads)
        const end: Promise<void> = endOf(work).then(() => {
            reads.delete(end)
            if (reads.size === 0) reading.delete(key)
        })
        reads.add(end)
        return work
    }

    async function write(key: string, entry: Entry, value: string | null): Promise<void> {
        entry.running += 1
        try {
            const reads = reading.get(key)
            if (reads) await Promise.all(reads)
            await store.set(key, value)
            // An older value landed after a newer write began, so the order in the store is not known
            if (value !== entry.value) rewrite(key, entry)
            else entry.isStored = true
        } finally {
            entry.running -= 1
            if (entry.isStored && entry.running === 0) entries.delete(key)
        }
    }

    function rewrite(key: string, entry: Entry): void {
        entry.isStored = false
        // The store reports its own failures, and the entry stays: the next read still gets the last value
        write(key, entry, entry.value).catch(() => {})
    }

    async function get(key: string): Promise<string | null> {
        const entry = entries.get(key)
        return entry ? entry.value : read(key)
    }

    function set(key: string, value: string | null): Promise<void> {
        const entry = entries.get(key) ?? { value, isStored: false, running: 0 }
        entry.value = value
        entry.isStored = false
        entries.set(key, entry)
        return write(key, entry, value)
    }

    return {
        open() {
            let isRetired = false
            return {
                storage: {
                    get,
                    set: async (key, value) => (isRetired ? undefined : set(key, value)),
                },
                retire() {
                    isRetired = true
                },
            }
        },
    }
}
