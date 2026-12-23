import {
    buildSections,
    type SearchPackage,
} from '@tinycld/core/shared/internal/lib/search/build-sections'
import type { SearchRow } from '@tinycld/core/shared/lib/search/types'
import { describe, expect, it } from 'vitest'

const PACKAGES: SearchPackage[] = [
    { name: 'gizmos', label: 'Gizmos', icon: 'mail', order: 5 },
    { name: 'cogs', label: 'Cogs', icon: 'hard-drive', order: 12 },
    { name: 'gadgets', label: 'Gadgets', icon: 'square-kanban', order: 25 },
]

const row = (pkg: string, id: string, title: string): SearchRow => ({
    package: pkg,
    id,
    title,
    at: null,
})

// The rows are in their order already, so the tests are of the sections only. `merge-rows.test.ts` has the order.
describe('buildSections', () => {
    it('returns one flat badged section when no chips are set', () => {
        const ordered = [row('cogs', 'd1', 'budget'), row('gizmos', 'm1', 'Q3 approval')]
        const sections = buildSections(
            { gizmos: [ordered[1]], cogs: [ordered[0]] },
            PACKAGES,
            [],
            ordered
        )
        expect(sections).toHaveLength(1)
        expect(sections[0].title).toBeUndefined()
        expect(sections[0].showBadges).toBe(true)
        // In the order that they came in
        expect(sections[0].rows.map(r => r.id)).toEqual(['d1', 'm1'])
    })

    it('returns one unbadged section when exactly one chip is set', () => {
        const ordered = [row('gizmos', 'm1', 'Q3'), row('gizmos', 'm2', 'budget')]
        const sections = buildSections({ gizmos: ordered }, PACKAGES, ['gizmos'], ordered)
        expect(sections).toHaveLength(1)
        // One package means a per-row badge would just repeat the chip.
        expect(sections[0].showBadges).toBe(false)
        expect(sections[0].rows.map(r => r.id)).toEqual(['m1', 'm2'])
    })

    it('groups by package in the order of the packages when 2+ chips are set', () => {
        const gadgets = row('gadgets', 'c1', 'budget')
        const gizmos = row('gizmos', 'm1', 'budget')
        const sections = buildSections(
            { gadgets: [gadgets], gizmos: [gizmos] },
            PACKAGES,
            ['gadgets', 'gizmos'],
            // The first row is of gadgets, but the sections have the order of the packages
            [gadgets, gizmos]
        )
        expect(sections.map(s => s.title)).toEqual(['Gizmos', 'Gadgets'])
        expect(sections.map(s => s.icon)).toEqual(['mail', 'square-kanban'])
    })

    it('omits a package that returned no rows', () => {
        const gizmos = row('gizmos', 'm1', 'budget')
        const sections = buildSections(
            { gadgets: [], gizmos: [gizmos] },
            PACKAGES,
            ['gadgets', 'gizmos'],
            [gizmos]
        )
        expect(sections.map(s => s.title)).toEqual(['Gizmos'])
    })

    it('returns no sections when nothing matched', () => {
        expect(buildSections({}, PACKAGES, [], [])).toEqual([])
    })
})
