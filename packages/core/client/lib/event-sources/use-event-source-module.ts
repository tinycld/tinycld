import { eventSources } from '@tinycld/core/client/internal/lib/event-sources/registry'
import { useGivenSources } from '@tinycld/core/client/internal/lib/event-sources/use-given-sources'
import type { EventSourceModule } from '@tinycld/core/client/lib/event-sources/types'
import { useEffect } from 'react'

/**
 * The module of one source, by its `key`. Null until it is loaded, and for a source that is not there or has no
 * `useEventSource`. A failed load is tried again at the next mount.
 *
 * Do not call `module.useEventSource` in the component that calls this hook: a hook must run on each render of its
 * component. Mount a child when the module is there.
 */
export function useEventSourceModule(target: string, key: string): EventSourceModule | null {
    const source = useGivenSources(target).find(given => given.key === key)
    const module = eventSources.useStore(state => (source ? state.modules.get(source) : null))
    useEffect(() => {
        if (source) void eventSources.loadModule(source)
    }, [source])
    return module ?? null
}
