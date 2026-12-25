import type { SlotEntry } from 'ferrobase:packages'
import {
    createEventSources,
    type EventSourceRegistry,
    sourcesOfTarget,
} from '@tinycld/core/client/internal/lib/event-sources/registry'
import type { EventSourceModule } from '@tinycld/core/client/lib/event-sources/types'
import { log } from '@tinycld/core/client/lib/logger'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const module: EventSourceModule = { useEventSource: () => ({ items: [], isLoading: false }) }

const source = (id: string, extra?: Record<string, unknown>) => ({
    target: 'sprockets',
    id,
    label: id,
    position: 0,
    load: vi.fn(async () => module),
    ...extra,
})

const entry = (pkg: string, value: unknown): SlotEntry<unknown> => ({
    slot: 'core.eventSources',
    package: pkg,
    order: 0,
    load: vi.fn(async () => ({ default: value })),
})

async function loaded(...entries: SlotEntry<unknown>[]) {
    const registry = createEventSources(() => entries)
    await registry.loadSources()
    return registry
}

const sourcesOf = (registry: EventSourceRegistry) => registry.useStore.getState().sources
const keysOf = (registry: EventSourceRegistry) => sourcesOf(registry).map(({ key }) => key)
const moduleOf = (registry: EventSourceRegistry, key: string) => {
    const found = sourcesOf(registry).find(given => given.key === key)
    if (!found) throw new Error(`no source ${key}`)
    return { found, read: () => registry.useStore.getState().modules.get(found) }
}

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
    errors = vi.spyOn(log, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
    vi.restoreAllMocks()
})

describe('the sources', () => {
    it('are in the order of their position, then of their package', async () => {
        const registry = await loaded(
            entry('widgets', [source('due', { position: 1 }), source('late', { position: 9 })]),
            entry('gadgets', [source('due', { position: 1 }), source('early')])
        )
        expect(keysOf(registry)).toEqual([
            'gadgets/early',
            'gadgets/due',
            'widgets/due',
            'widgets/late',
        ])
        expect(sourcesOf(registry)[1]).toMatchObject({
            package: 'gadgets',
            id: 'due',
            target: 'sprockets',
            position: 1,
        })
    })

    it('of a host are only those with its target', async () => {
        const registry = await loaded(
            entry('widgets', [source('due'), source('booked', { target: 'timeline' })]),
            entry('gadgets', [source('late', { target: 'timeline' })])
        )
        const found = sourcesOfTarget(sourcesOf(registry), 'sprockets')
        expect(found.map(({ key }) => key)).toEqual(['widgets/due'])
    })

    it('leave out a second source with the same target, id and package', async () => {
        const registry = await loaded(
            entry('widgets', [
                source('due', { label: 'First' }),
                source('due', { label: 'Second' }),
                source('due', { target: 'timeline' }),
            ])
        )
        expect(sourcesOf(registry).map(({ target, label }) => [target, label])).toEqual([
            ['sprockets', 'First'],
            ['timeline', 'due'],
        ])
        expect(errors).toHaveBeenCalledExactlyOnceWith('core.event-source', expect.any(Error), {
            target: 'sprockets',
            package: 'widgets',
            id: 'due',
        })
    })

    it('leave out an entry that is not a list of sources, and keep the others', async () => {
        const registry = await loaded(
            entry('widgets', [{ target: 'sprockets', id: 'due' }]),
            entry('gadgets', [source('due')])
        )
        expect(keysOf(registry)).toEqual(['gadgets/due'])
        expect(errors).toHaveBeenCalledExactlyOnceWith('core.slot', expect.anything(), {
            slot: 'core.eventSources',
            package: 'widgets',
        })
    })

    it('load an entry again after it failed', async () => {
        const widgets = entry('widgets', [source('due')])
        vi.mocked(widgets.load).mockRejectedValueOnce(new Error('offline'))
        const gadgets = entry('gadgets', [source('due')])
        const registry = await loaded(widgets, gadgets)
        expect(keysOf(registry)).toEqual(['gadgets/due'])
        await registry.loadSources()
        expect(keysOf(registry)).toEqual(['gadgets/due', 'widgets/due'])
        expect(gadgets.load).toHaveBeenCalledTimes(1)
    })
})

describe('the module of a source', () => {
    it('loads one time, and two packages with one id do not mix', async () => {
        const other: EventSourceModule = { useEventSource: module.useEventSource }
        const load = vi.fn(async () => other)
        const registry = await loaded(
            entry('widgets', [source('due')]),
            entry('gadgets', [source('due', { load })])
        )
        const widgets = moduleOf(registry, 'widgets/due')
        const gadgets = moduleOf(registry, 'gadgets/due')
        await registry.loadModule(gadgets.found)
        await registry.loadModule(gadgets.found)
        expect(gadgets.read()).toBe(other)
        expect(widgets.read()).toBeUndefined()
        expect(load).toHaveBeenCalledTimes(1)
    })

    it('is null with one log line when it has no useEventSource, and the others load', async () => {
        const load = vi.fn(async () => ({ somethingElse: true }))
        const registry = await loaded(entry('widgets', [source('broken', { load }), source('due')]))
        const broken = moduleOf(registry, 'widgets/broken')
        await registry.loadModule(broken.found)
        await registry.loadModule(broken.found)
        expect(broken.read()).toBeNull()
        expect(load).toHaveBeenCalledTimes(1)
        expect(errors).toHaveBeenCalledExactlyOnceWith('core.event-source', expect.any(Error), {
            target: 'sprockets',
            package: 'widgets',
            id: 'broken',
        })

        const due = moduleOf(registry, 'widgets/due')
        await registry.loadModule(due.found)
        expect(due.read()).toBe(module)
    })

    it('loads again after a failed load, which has one log line', async () => {
        const load = vi.fn(async () => module)
        load.mockRejectedValueOnce(new Error('offline'))
        const registry = await loaded(entry('widgets', [source('due', { load })]))
        const due = moduleOf(registry, 'widgets/due')
        await registry.loadModule(due.found)
        expect(due.read()).toBeUndefined()
        expect(errors).toHaveBeenCalledExactlyOnceWith('core.event-source', expect.any(Error), {
            target: 'sprockets',
            package: 'widgets',
            id: 'due',
        })
        await registry.loadModule(due.found)
        expect(due.read()).toBe(module)
    })
})
