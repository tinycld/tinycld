import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import {
    eventSources,
    type GivenSource,
} from '@tinycld/core/client/internal/lib/event-sources/registry'
import type { RegisteredEventSource } from '@tinycld/core/client/lib/event-sources/types'
import { useEffect, useMemo } from 'react'

const packageOf = (source: GivenSource) => source.package

/** The sources of the host `target` whose package shows. It loads the lists of the packages at the first mount. */
export function useGivenSources(target: string): readonly GivenSource[] {
    const sources = eventSources.useStore(state => state.sources)
    const open = useOpenPackages(sources, packageOf)
    useEffect(() => {
        void eventSources.loadSources()
    }, [])
    return useMemo(() => open.filter(source => source.target === target), [open, target])
}

/**
 * The sources that the packages give to the package `target`, in their order. Mount one component for each, with
 * `key={source.key}`, and read its module there with `useEventSourceModule`.
 */
export const usePackageEventSources = (target: string): readonly RegisteredEventSource[] =>
    useGivenSources(target)
