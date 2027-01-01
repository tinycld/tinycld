import type { SlotEntry } from 'ferrobase:packages'
import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { log } from '@tinycld/core/client/lib/logger'

const LOAD_LIMIT_MS = 10_000

export class LoadLimitError extends Error {}

/** `inTime` for a file of a package. */
export const loadInTime = <T>(load: () => Promise<T>): Promise<T> =>
    inTime(load(), LOAD_LIMIT_MS, () => new LoadLimitError('The entry did not load in time'))

/**
 * The data of an entry of a slot, or null when it does not load, or when `check` refuses it. It never rejects: a broken
 * package must not stop the others.
 */
export async function loadSlotData<Data>(
    entry: SlotEntry<unknown>,
    check: (pkg: string, value: unknown) => Data
): Promise<Data | null> {
    try {
        const module = await loadInTime(() => entry.load())
        return check(entry.package, module.default)
    } catch (error) {
        log.error('core.slot', error, { slot: entry.slot, package: entry.package })
        return null
    }
}

/**
 * A function that loads the data of the entries of a slot and gives it to `take`. Calls at one time share one load. It
 * never rejects, and a later call loads only the entries that failed.
 */
export function slotLoader<Data>(
    entries: () => readonly SlotEntry<unknown>[],
    check: (pkg: string, value: unknown) => Data,
    take: (pkg: string, data: Data) => void
): () => Promise<void> {
    const loaded = new Set<SlotEntry<unknown>>()
    let running: Promise<void> | null = null

    const loadEntry = async (entry: SlotEntry<unknown>) => {
        const data = await loadSlotData(entry, check)
        if (data === null) return
        loaded.add(entry)
        take(entry.package, data)
    }
    const loadMissing = async () => {
        await Promise.all(
            entries()
                .filter(entry => !loaded.has(entry))
                .map(loadEntry)
        )
    }
    return () => {
        running ??= loadMissing().finally(() => {
            running = null
        })
        return running
    }
}
