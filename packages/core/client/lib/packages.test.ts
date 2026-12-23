import { usePackages, useSortedPackages } from '@tinycld/core/client/lib/packages'
import { describe, expect, it, vi } from 'vitest'

vi.mock('ferrobase:packages', () => {
    const entry = (name: string, order: number | null, mount: string | null = `/${name}`) => ({
        name,
        version: '1.0.0',
        mount,
        nav: order === null ? null : { label: name.toUpperCase(), icon: 'box', order },
        settings: [],
        help: [],
    })
    return {
        packages: [
            entry('gizmos', 20),
            entry('tools', null),
            entry('cogs', 10),
            entry('pageless', 5, null),
        ],
    }
})

describe('useSortedPackages', () => {
    it('gives the packages with a navigation entry in its order', () => {
        expect(useSortedPackages()).toEqual([
            { package: 'cogs', label: 'COGS', icon: 'box', href: '/cogs' },
            { package: 'gizmos', label: 'GIZMOS', icon: 'box', href: '/gizmos' },
        ])
    })

    it('gives the same list each time, so an effect that names it does not run again', () => {
        expect(useSortedPackages()).toBe(useSortedPackages())
    })
})

describe('usePackages', () => {
    it('gives each installed package, also one with no page', () => {
        expect(usePackages().map(({ name }) => name)).toEqual([
            'gizmos',
            'tools',
            'cogs',
            'pageless',
        ])
    })
})
