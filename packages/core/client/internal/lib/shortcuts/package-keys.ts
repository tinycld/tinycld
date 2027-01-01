import type { SlotEntry } from 'ferrobase:packages'
import { loadSlotData } from '@tinycld/core/client/internal/lib/slot-loads'
import { log } from '@tinycld/core/client/lib/logger'
import type { PackageKey } from '@tinycld/core/client/lib/shortcuts/package-key'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

export interface PackageShortcut {
    package: string
    label: string
    letter: string
}

// The type check of a package can be skipped
const keySchema = z.object({ letter: z.string().regex(/^[a-z]$/) })
const checkedKey = (_pkg: string, value: unknown) => keySchema.parse(value)

/**
 * The key of each app that gives one, in the order of `apps`: of two apps with one letter, the first one has it. An entry
 * that does not load or is wrong, and a letter that another app has, each give one log line. It never rejects.
 */
export async function loadPackageKeys(
    entries: readonly SlotEntry<PackageKey>[],
    apps: readonly { package: string; label: string }[]
): Promise<PackageShortcut[]> {
    const loaded = await Promise.all(
        entries.map(async entry => [entry.package, await loadSlotData(entry, checkedKey)] as const)
    )
    const letters = new Map(loaded.map(([name, key]) => [name, key?.letter]))
    const holders = new Map<string, PackageShortcut>()
    for (const { package: name, label } of apps) {
        const letter = letters.get(name)
        if (letter === undefined) continue
        const holder = holders.get(letter)
        if (holder) {
            const detail = { package: name, letter, holder: holder.package }
            log.warn('core.package-key', 'another package has this letter', detail)
            continue
        }
        holders.set(letter, { package: name, label, letter })
    }
    return [...holders.values()]
}
