import { type ClientPackageEntry, packages, type SlotEntry, slot } from 'ferrobase:packages'
import type { SearchPackage } from '@tinycld/core/shared/internal/lib/search/build-sections'
import type { SearchAdapterModule, SearchContribution } from '@tinycld/core/shared/lib/search/types'

type SearchEntry = SlotEntry<SearchContribution>

/** The packages that give a search, in the order of the navigation. It loads no code of them. */
export function searchPackagesOf(
    entries: readonly SlotEntry<unknown>[],
    installed: readonly ClientPackageEntry[]
): SearchPackage[] {
    const names = [...new Set(entries.map(entry => entry.package))]
    const found = names.map(name => {
        const nav = installed.find(entry => entry.name === name)?.nav
        return {
            name,
            label: nav?.label ?? name,
            icon: nav?.icon ?? 'search',
            order: nav?.order ?? Number.MAX_SAFE_INTEGER,
        }
    })
    return found.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
}

/** What a package gives to the open search. */
export interface LoadedSearch extends SearchAdapterModule {
    label: string | undefined
}

/** Loads the entry of a package and its actions. It fails when the package gives something else. */
export async function loadSearchOf(
    entries: readonly SearchEntry[],
    name: string
): Promise<LoadedSearch> {
    const entry = entries.find(given => given.package === name)
    if (entry === undefined) throw new Error(`The package ${name} gives no search`)
    const { label, load } = (await entry.load()).default
    const { useSearchActions } = await load()
    if (typeof useSearchActions !== 'function') {
        throw new Error(`The search of the package ${name} has no useSearchActions`)
    }
    return { label, useSearchActions }
}

const entries = slot('core.search')

/** Fixed in the build. A closed package is in it too: a screen uses `useOpenSearchPackages`. */
export const searchPackages: readonly SearchPackage[] = searchPackagesOf(entries, packages)

export const loadSearch = (name: string) => loadSearchOf(entries, name)

export const searchEntryOf = (name: string) => entries.find(entry => entry.package === name)
