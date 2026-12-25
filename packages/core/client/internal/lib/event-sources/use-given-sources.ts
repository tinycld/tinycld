import { useOpenPackages } from '@tinycld/core/client/internal/lib/closed-packages'
import {
    eventSources,
    type GivenSource,
    sourcesOfTarget,
} from '@tinycld/core/client/internal/lib/event-sources/registry'
import { useEffect, useMemo } from 'react'

const packageOf = (source: GivenSource) => source.package

/** The sources of the host `target` whose package shows. It loads the lists of the packages at the first mount. */
export function useGivenSources(target: string): readonly GivenSource[] {
    const sources = eventSources.useStore(state => state.sources)
    const open = useOpenPackages(sources, packageOf)
    useEffect(() => {
        void eventSources.loadSources()
    }, [])
    return useMemo(() => sourcesOfTarget(open, target), [open, target])
}
