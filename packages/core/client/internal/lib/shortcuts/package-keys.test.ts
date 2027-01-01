import type { SlotEntry } from 'ferrobase:packages'
import type { PackageKey } from '@tinycld/core/client/lib/shortcuts/package-key'
import { describe, expect, it, vi } from 'vitest'
import { loadPackageKeys } from './package-keys'

vi.mock('ferrobase:packages', () => ({ slot: () => [], packages: [] }))

function entry(name: string, value: unknown): SlotEntry<PackageKey> {
    const load = async () => ({ default: value as PackageKey })
    return { slot: 'core.packageKey', package: name, order: 0, load }
}

const app = (name: string) => ({ package: name, label: name.toUpperCase(), href: `/${name}` })

const keysOf = async (entries: SlotEntry<PackageKey>[], apps: ReturnType<typeof app>[]) =>
    (await loadPackageKeys(entries, apps)).map(key => `${key.package}:${key.letter}`)

describe('loadPackageKeys', () => {
    it('gives the keys in the order of the apps, with the label of each one', async () => {
        const entries = [entry('widgets', { letter: 'w' }), entry('gizmos', { letter: 'g' })]
        expect(await loadPackageKeys(entries, [app('gizmos'), app('widgets')])).toEqual([
            { package: 'gizmos', label: 'GIZMOS', letter: 'g' },
            { package: 'widgets', label: 'WIDGETS', letter: 'w' },
        ])
    })

    it('gives a letter of two packages to the first app', async () => {
        const entries = [entry('widgets', { letter: 'g' }), entry('gizmos', { letter: 'g' })]
        expect(await keysOf(entries, [app('gizmos'), app('widgets')])).toEqual(['gizmos:g'])
    })

    it('leaves out each value that is not one letter of a to z, and keeps the others', async () => {
        const wrong = ['G', '1', 'ab', '', 'é', undefined]
        const apps = wrong.map((_, index) => app(`wrong${index}`))
        const entries = wrong.map((letter, index) => entry(`wrong${index}`, { letter }))
        entries.push(entry('gizmos', { letter: 'g' }))
        expect(await keysOf(entries, [...apps, app('gizmos')])).toEqual(['gizmos:g'])
    })

    it('keeps the other keys when an entry does not load', async () => {
        const broken: SlotEntry<PackageKey> = {
            ...entry('widgets', {}),
            load: () => Promise.reject(new Error('offline')),
        }
        const entries = [broken, entry('gizmos', { letter: 'g' })]
        expect(await keysOf(entries, [app('widgets'), app('gizmos')])).toEqual(['gizmos:g'])
    })

    it('gives no key to a package with no app, and does not give its letter away', async () => {
        const entries = [entry('ghost', { letter: 'g' }), entry('gizmos', { letter: 'g' })]
        expect(await keysOf(entries, [app('gizmos')])).toEqual(['gizmos:g'])
    })
})
