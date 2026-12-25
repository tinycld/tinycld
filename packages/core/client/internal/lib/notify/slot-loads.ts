import type { SlotEntry } from 'ferrobase:packages'
import { inTime } from '@tinycld/core/client/internal/lib/time-limit'
import { log } from '@tinycld/core/client/lib/logger'

const LOAD_LIMIT_MS = 10_000

/**
 * The data of an entry of a slot, or null when it does not load, or when `check` refuses it. It never rejects: a broken
 * package must not stop the others.
 */
export async function loadSlotData<Data>(
    entry: SlotEntry<unknown>,
    check: (pkg: string, value: unknown) => Data
): Promise<Data | null> {
    try {
        const tooLate = () => new Error('The entry did not load in time')
        const module = await inTime(entry.load(), LOAD_LIMIT_MS, tooLate)
        return check(entry.package, module.default)
    } catch (error) {
        log.error('core.slot', error, { slot: entry.slot, package: entry.package })
        return null
    }
}
