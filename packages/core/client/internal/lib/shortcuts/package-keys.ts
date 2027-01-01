import type { SlotEntry } from 'ferrobase:packages'
import { LoadLimitError, loadInTime } from '@tinycld/core/client/internal/lib/slot-loads'
import { log } from '@tinycld/core/client/lib/logger'
import type { PackageKey } from '@tinycld/core/client/lib/shortcuts/package-key'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { isChunkLoadError } from 'one'

export interface PackageShortcut {
    package: string
    label: string
    letter: string
}

export interface LoadedPackageKeys {
    keys: PackageShortcut[]
    /** The file of at least one entry did not come, which a later call can get. */
    isLost: boolean
}

// The type check of a package can be skipped
const keySchema = z.object({ letter: z.string().regex(/^[a-z]$/) })

/**
 * A function that gives the key of each app that has one, in the order of `apps`: of two apps with one letter, the first
 * one has it. It never rejects. A later call loads only the files that did not come, and repeats no log line.
 */
export function packageKeyLoader(
    entries: readonly SlotEntry<PackageKey>[],
    apps: readonly { package: string; label: string }[]
): () => Promise<LoadedPackageKeys> {
    // A wrong entry is here too, with no letter: another try gives the same
    const settled = new Map<string, string | undefined>()
    const logged = new Set<string>()

    const warnOnce = (line: string, ...args: Parameters<typeof log.warn>) => {
        if (logged.has(line)) return
        logged.add(line)
        log.warn(...args)
    }
    const loadEntry = async (entry: SlotEntry<PackageKey>) => {
        const extra = { slot: entry.slot, package: entry.package }
        try {
            const module = await loadInTime(() => entry.load())
            settled.set(entry.package, keySchema.parse(module.default).letter)
        } catch (error) {
            // The network is away, or the server has a new version: no defect
            if (error instanceof LoadLimitError || isChunkLoadError(error as Error)) {
                warnOnce(`lost ${entry.package}`, 'core.slot', String(error), extra)
                return
            }
            settled.set(entry.package, undefined)
            log.error('core.slot', error, extra)
        }
    }
    const keysOf = () => {
        const holders = new Map<string, PackageShortcut>()
        for (const { package: name, label } of apps) {
            const letter = settled.get(name)
            if (letter === undefined) continue
            const holder = holders.get(letter)
            if (holder) {
                const detail = { package: name, letter, holder: holder.package }
                const line = `letter ${name} ${holder.package}`
                warnOnce(line, 'core.package-key', 'another package has this letter', detail)
                continue
            }
            holders.set(letter, { package: name, label, letter })
        }
        return [...holders.values()]
    }
    return async () => {
        await Promise.all(entries.filter(entry => !settled.has(entry.package)).map(loadEntry))
        return { keys: keysOf(), isLost: entries.some(entry => !settled.has(entry.package)) }
    }
}
