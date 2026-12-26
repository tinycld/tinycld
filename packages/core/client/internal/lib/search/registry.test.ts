import type { ClientPackageEntry, SlotEntry } from 'ferrobase:packages'
import { loadSearchOf, searchPackagesOf } from '@tinycld/core/client/internal/lib/search/registry'
import type { SearchAdapterModule, SearchContribution } from '@tinycld/core/shared/lib/search/types'
import { describe, expect, it, vi } from 'vitest'

const installed = (name: string, nav: ClientPackageEntry['nav']): ClientPackageEntry => ({
    name,
    version: '1.0.0',
    mount: `/${name}`,
    publicMount: null,
    nav,
    settings: [],
    help: [],
})

const adapter: SearchAdapterModule = { useSearchActions: () => ({ onSelect: () => undefined }) }

const entryOf = (name: string, contribution: SearchContribution) => ({
    slot: 'core.search',
    package: name,
    order: 0,
    load: vi.fn(async () => ({ default: contribution })),
})

const given = (name: string) => entryOf(name, { load: async () => adapter })

describe('searchPackagesOf', () => {
    const packages = [
        installed('gizmos', { label: 'Gizmos', icon: 'box', order: 20 }),
        installed('cogs', { label: 'Cogs', icon: 'tag', order: 10 }),
        installed('silent', { label: 'Silent', icon: 'box', order: 1 }),
    ]

    it('gives the packages with an entry in the order of the navigation, and loads nothing', () => {
        const entries = [given('gizmos'), given('cogs')]
        expect(searchPackagesOf(entries, packages)).toEqual([
            { name: 'cogs', label: 'Cogs', icon: 'tag', order: 10 },
            { name: 'gizmos', label: 'Gizmos', icon: 'box', order: 20 },
        ])
        for (const { load } of entries) expect(load).not.toHaveBeenCalled()
    })

    // Such a package is not in the list of the build
    it('puts a package with no navigation last, with its name', () => {
        const found = searchPackagesOf([given('pageless'), given('cogs')], packages)
        expect(found.map(({ name, label }) => [name, label])).toEqual([
            ['cogs', 'Cogs'],
            ['pageless', 'pageless'],
        ])
    })

    it('gives a package with two entries one time', () => {
        expect(searchPackagesOf([given('cogs'), given('cogs')], packages)).toHaveLength(1)
    })
})

describe('loadSearchOf', () => {
    it('gives the label of the entry and the actions of its module', async () => {
        const entry: SlotEntry<SearchContribution> = entryOf('cogs', {
            label: 'All cogs',
            load: async () => adapter,
        })
        expect(await loadSearchOf([given('gizmos'), entry], 'cogs')).toEqual({
            label: 'All cogs',
            useSearchActions: adapter.useSearchActions,
        })
    })

    it('fails for a module with no `useSearchActions`, and names the package', async () => {
        const wrong = { other: 1 } as unknown as SearchAdapterModule
        const entry = entryOf('cogs', { load: async () => wrong })
        await expect(loadSearchOf([entry], 'cogs')).rejects.toThrow('cogs')
    })
})
