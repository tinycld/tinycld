import type { SlotEntry } from 'ferrobase:packages'
import { log } from '@tinycld/core/client/lib/logger'
import type { PackageKey } from '@tinycld/core/client/lib/shortcuts/package-key'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { packageKeyLoader } from './package-keys'

vi.mock('ferrobase:packages', () => ({ slot: () => [], packages: [] }))

function entry(name: string, value: unknown): SlotEntry<PackageKey> {
    const load = async () => ({ default: value as PackageKey })
    return { slot: 'core.packageKey', package: name, order: 0, load }
}

const app = (name: string) => ({ package: name, label: name.toUpperCase(), href: `/${name}` })

const keysOf = async (entries: SlotEntry<PackageKey>[], apps: ReturnType<typeof app>[]) =>
    (await packageKeyLoader(entries, apps)()).keys.map(key => `${key.package}:${key.letter}`)

afterEach(() => vi.restoreAllMocks())

describe('packageKeyLoader', () => {
    it('gives the keys in the order of the apps, with the label of each one', async () => {
        const entries = [entry('widgets', { letter: 'w' }), entry('gizmos', { letter: 'g' })]
        const load = packageKeyLoader(entries, [app('gizmos'), app('widgets')])
        expect((await load()).keys).toEqual([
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

    it('logs a wrong entry and a double letter one time, and has nothing to load again', async () => {
        const error = vi.spyOn(log, 'error').mockImplementation(() => {})
        const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
        const entries = [
            entry('wrong', { letter: 'G' }),
            entry('widgets', { letter: 'g' }),
            entry('gizmos', { letter: 'g' }),
        ]
        const load = packageKeyLoader(entries, ['wrong', 'widgets', 'gizmos'].map(app))
        expect((await load()).isLost).toBe(false)
        await load()
        expect(error).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledTimes(1)
    })

    it('loads again only a file that did not come, with one log line for it', async () => {
        const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
        const gone = new TypeError('Failed to fetch dynamically imported module: x')
        const lost = entry('widgets', { letter: 'w' })
        const lostLoad = vi.fn(lost.load).mockRejectedValueOnce(gone).mockRejectedValueOnce(gone)
        const other = entry('gizmos', { letter: 'g' })
        const otherLoad = vi.fn(other.load)
        const entries = [
            { ...lost, load: lostLoad },
            { ...other, load: otherLoad },
        ]
        const load = packageKeyLoader(entries, [app('widgets'), app('gizmos')])
        expect((await load()).isLost).toBe(true)
        expect((await load()).isLost).toBe(true)
        const third = await load()
        expect(third.isLost).toBe(false)
        expect(third.keys.map(key => key.letter)).toEqual(['w', 'g'])
        expect(warn).toHaveBeenCalledTimes(1)
        expect(otherLoad).toHaveBeenCalledTimes(1)
    })
})
