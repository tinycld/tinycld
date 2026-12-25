import { readdirSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { APP_PAGES, recordHrefOf } from './record-href'

vi.mock('ferrobase:packages', () => ({ packages: [] }))

const mountOf = (name: string) => (name === 'widgets' ? '/a/widgets' : null)

describe('recordHrefOf', () => {
    it('puts the path below the address of its package', () => {
        expect(recordHrefOf('widgets/gear/7', mountOf)).toBe('/a/widgets/gear/7')
        expect(recordHrefOf('/widgets/gear/7', mountOf)).toBe('/a/widgets/gear/7')
    })

    it('keeps the query and the hash', () => {
        expect(recordHrefOf('widgets?tab=a#top', mountOf)).toBe('/a/widgets?tab=a#top')
        expect(recordHrefOf('widgets/gear?from=x', mountOf)).toBe('/a/widgets/gear?from=x')
    })

    it('opens a page of the app itself', () => {
        expect(recordHrefOf('settings/members', mountOf)).toBe('/a/settings/members')
        expect(recordHrefOf('/help?topic=core:reports', mountOf)).toBe('/a/help?topic=core:reports')
        expect(recordHrefOf('reports', mountOf)).toBe('/a/reports')
    })

    // A new page of the app must be in the list
    it('knows each page of the app', () => {
        const pages = readdirSync('app/a/(app)', { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .map(entry => entry.name)
        expect([...APP_PAGES].sort()).toEqual(pages.sort())
    })

    it('gives nothing for a package with no page', () => {
        expect(recordHrefOf('gadgets/part/1', mountOf)).toBeNull()
        expect(recordHrefOf('', mountOf)).toBeNull()
    })
})
