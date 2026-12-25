import { type SlotEntry, slot } from 'ferrobase:packages'
import { loadInTime, slotLoader } from '@tinycld/core/client/internal/lib/slot-loads'
import { isRecord } from '@tinycld/core/client/lib/errors'
import type {
    EventSource,
    EventSourceModule,
    EventSources,
    RegisteredEventSource,
} from '@tinycld/core/client/lib/event-sources/types'
import { log } from '@tinycld/core/client/lib/logger'
import { create } from '@tinycld/core/client/lib/store'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** A source as the app holds it: with what the list of a host does not need. */
export type GivenSource = RegisteredEventSource & Pick<EventSource, 'target' | 'load'>

interface State {
    sources: readonly GivenSource[]
    /** By source. Null for a module with no `useEventSource`. A source with no entry has no module yet. */
    modules: ReadonlyMap<GivenSource, EventSourceModule | null>
}

const sourcesSchema: z.ZodType<EventSources> = z.array(
    z.object({
        target: z.string().min(1),
        id: z.string().min(1),
        label: z.string().min(1),
        color: z.string().optional(),
        position: z.number(),
        load: z.custom<EventSource['load']>(value => typeof value === 'function'),
    })
)

const hasHook = (module: unknown): module is EventSourceModule =>
    isRecord(module) && typeof module.useEventSource === 'function'

// The type check of a package can be skipped
const checkedSources = (_pkg: string, value: unknown) => sourcesSchema.parse(value)

const problemOf = (source: GivenSource) => ({
    target: source.target,
    package: source.package,
    id: source.id,
})

/** The order does not depend on the order of the loads. */
const byPosition = (a: GivenSource, b: GivenSource) =>
    a.position - b.position || a.package.localeCompare(b.package)

function withSources(
    held: readonly GivenSource[],
    pkg: string,
    given: EventSources
): GivenSource[] {
    const sources = [...held]
    for (const { id, ...source } of given) {
        const added = { ...source, id, package: pkg, key: `${pkg}/${id}` }
        if (sources.some(other => other.key === added.key && other.target === added.target)) {
            const error = new Error('A second source with this target and id is left out')
            log.error('core.event-source', error, problemOf(added))
            continue
        }
        sources.push(added)
    }
    return sources.sort(byPosition)
}

/** A host shows only what a package gave to it, not what another host got. */
export const sourcesOfTarget = (sources: readonly GivenSource[], target: string) =>
    sources.filter(source => source.target === target)

/** A factory, so that a test gives its own entries. */
export function createEventSources(entries: () => readonly SlotEntry<unknown>[]) {
    const useStore = create<State>()(() => ({ sources: [], modules: new Map() }))
    const running = new Map<GivenSource, Promise<void>>()

    const loadSources = slotLoader(entries, checkedSources, (pkg, given) =>
        useStore.setState(state => ({ sources: withSources(state.sources, pkg, given) }))
    )

    const keep = (source: GivenSource, module: EventSourceModule | null) =>
        useStore.setState(state => ({ modules: new Map(state.modules).set(source, module) }))

    // It keeps nothing after a failed load, so that the next mount of the host tries again
    const take = async (source: GivenSource) => {
        try {
            const module = await loadInTime(source.load)
            if (hasHook(module)) return keep(source, module)
            keep(source, null)
            const error = new Error('The module of the source has no useEventSource')
            log.error('core.event-source', error, problemOf(source))
        } catch (error) {
            log.error('core.event-source', error, problemOf(source))
        }
    }

    /** It never rejects. */
    function loadModule(source: GivenSource): Promise<void> {
        if (useStore.getState().modules.has(source)) return Promise.resolve()
        const load = running.get(source) ?? take(source).finally(() => running.delete(source))
        running.set(source, load)
        return load
    }

    return { useStore, loadSources, loadModule }
}

export type EventSourceRegistry = ReturnType<typeof createEventSources>

export const eventSources = createEventSources(() => slot('core.eventSources'))
